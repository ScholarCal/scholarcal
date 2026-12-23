-- Note sharing (ORG-007, docs/spec/organizations.md decision D10 as changed by
-- Ethan on Dec 22: shared and organization notes appear in the reader's
-- knowledge search).
--
-- Additive:
--   1. notification_queue_entity_type_check gains 'note' (share notices).
--   2. search_knowledge_chunks and match_related_knowledge also return NOTE
--      chunks the caller can read through a note_shares row or an accepted
--      organization membership. Chunks stay indexed once, under the author;
--      access is checked at query time, so a revoked share or a member who
--      leaves stops seeing the note immediately. Every other source type
--      (meetings, transcripts, emails, events) stays owner-only.
--      Both functions gain an `owner_user_id` result column (the chunk's author).
--
-- Rollback:
--   re-run the search_knowledge_chunks / match_related_knowledge definitions
--   from 20261118130000_knowledge_chunks_vector_search.sql (DROP these first:
--   the return type differs), DROP FUNCTION public.knowledge_readable_shared_notes(uuid),
--   and restore notification_queue_entity_type_check without 'note'.

-- Load pgvector in this session first. CREATE FUNCTION ... SET hnsw.iterative_scan
-- below fails with 42501 "permission denied to set parameter" while the vector
-- library is not loaded, because the GUC is then an unregistered placeholder that
-- only superusers may set. Prod hit this on Dec 23; 20261118130000 loaded the library
-- implicitly by creating vector columns earlier in the same file.
SELECT '[1]'::public.vector;

ALTER TABLE public.notification_queue DROP CONSTRAINT IF EXISTS notification_queue_entity_type_check;
ALTER TABLE public.notification_queue ADD CONSTRAINT notification_queue_entity_type_check CHECK (
  entity_type = ANY (ARRAY[
    'event', 'task', 'booking', 'contact_request', 'contact_connection',
    'calendar_invitation', 'agent_message', 'study_card',
    'organization', 'event_assignment', 'event_work_item',
    'note'
  ]::text[])
);

-- Notes written by someone else that p_user_id may read right now: shared with
-- them directly, or tagged with an organization they are an accepted member of.
CREATE OR REPLACE FUNCTION public.knowledge_readable_shared_notes(p_user_id uuid)
RETURNS TABLE (owner_user_id uuid, source_id text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT n.user_id, n.id::text
  FROM public.notes n
  WHERE n.user_id <> p_user_id
    AND n.deleted_at IS NULL
    AND (
      n.id IN (SELECT s.note_id FROM public.note_shares s WHERE s.shared_with_user_id = p_user_id)
      OR n.organization_id IN (
        SELECT m.organization_id FROM public.organization_members m
        WHERE m.user_id = p_user_id AND m.accepted_at IS NOT NULL)
    )
$function$;

REVOKE ALL ON FUNCTION public.knowledge_readable_shared_notes(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.knowledge_readable_shared_notes(uuid) TO service_role;

DROP FUNCTION IF EXISTS public.search_knowledge_chunks(uuid, vector, text, integer, text[], timestamptz, timestamptz, double precision, double precision, integer);
CREATE OR REPLACE FUNCTION public.search_knowledge_chunks(
  match_user_id uuid,
  query_embedding vector DEFAULT NULL,
  query_text text DEFAULT NULL,
  match_count integer DEFAULT 10,
  filter_source_types text[] DEFAULT NULL,
  filter_since timestamptz DEFAULT NULL,
  filter_until timestamptz DEFAULT NULL,
  min_similarity double precision DEFAULT 0.2,
  semantic_weight double precision DEFAULT 0.7,
  max_per_source integer DEFAULT 2
)
RETURNS TABLE (
  id uuid,
  source_type text,
  source_id text,
  chunk_index integer,
  content text,
  metadata jsonb,
  occurred_at timestamptz,
  similarity double precision,
  keyword_rank double precision,
  score double precision,
  owner_user_id uuid
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
SET hnsw.iterative_scan = 'relaxed_order'
AS $function$
  WITH params AS (
    SELECT
      LEAST(GREATEST(coalesce(match_count, 10), 1), 50) AS lim,
      LEAST(GREATEST(coalesce(max_per_source, 2), 1), 50) AS per,
      CASE WHEN nullif(btrim(coalesce(query_text, '')), '') IS NULL THEN NULL::tsquery
           WHEN query_text ~ '"' OR query_text ~ '(^|\s)-\S' THEN websearch_to_tsquery('english'::regconfig, query_text)
           ELSE replace(websearch_to_tsquery('english'::regconfig, query_text)::text, ' & ', ' | ')::tsquery END AS tsq,
      LEAST(GREATEST(coalesce(semantic_weight, 0.7), 0), 1)::double precision AS w
  ),
  -- Other people's notes the caller can read right now (query-time check).
  shared AS MATERIALIZED (
    SELECT r.owner_user_id, r.source_id FROM public.knowledge_readable_shared_notes(match_user_id) r
  ),
  -- The owner's own pool is unchanged (vector index scan filtered by owner);
  -- readable shared notes are a second, separately limited pool.
  semantic_pool AS (
    (SELECT c.id, c.user_id, c.source_type, c.source_id, c.chunk_index, c.embedding <=> query_embedding AS dist
     FROM public.knowledge_chunks c
     WHERE query_embedding IS NOT NULL
       AND c.user_id = match_user_id
       AND c.embedding IS NOT NULL
       AND (filter_source_types IS NULL OR c.source_type = ANY (filter_source_types))
       AND (filter_since IS NULL OR c.occurred_at >= filter_since)
       AND (filter_until IS NULL OR c.occurred_at < filter_until)
       AND public.knowledge_source_visible(match_user_id, c.source_type, c.source_id)
     ORDER BY c.embedding <=> query_embedding
     LIMIT (SELECT LEAST(p.lim * 20, 1000) FROM params p))
    UNION ALL
    (SELECT c.id, c.user_id, c.source_type, c.source_id, c.chunk_index, c.embedding <=> query_embedding AS dist
     FROM public.knowledge_chunks c
     JOIN shared s ON s.owner_user_id = c.user_id AND s.source_id = c.source_id
     WHERE query_embedding IS NOT NULL
       AND c.source_type = 'note'
       AND c.embedding IS NOT NULL
       AND (filter_source_types IS NULL OR c.source_type = ANY (filter_source_types))
       AND (filter_since IS NULL OR c.occurred_at >= filter_since)
       AND (filter_until IS NULL OR c.occurred_at < filter_until)
     ORDER BY c.embedding <=> query_embedding
     LIMIT (SELECT LEAST(p.lim * 20, 1000) FROM params p))
  ),
  semantic AS (
    SELECT sp.id
    FROM (
      SELECT s.id, s.dist,
        row_number() OVER (PARTITION BY s.user_id, s.source_type, s.source_id ORDER BY s.dist, s.chunk_index) AS rn
      FROM semantic_pool s
    ) sp
    WHERE sp.rn <= (SELECT p.per FROM params p)
    ORDER BY sp.dist
    LIMIT (SELECT p.lim * 4 FROM params p)
  ),
  keyword AS (
    SELECT kp.id
    FROM (
      SELECT c.id, ts_rank_cd(c.content_tsv, p.tsq, 32) AS kw,
        row_number() OVER (PARTITION BY c.user_id, c.source_type, c.source_id ORDER BY ts_rank_cd(c.content_tsv, p.tsq, 32) DESC, c.chunk_index) AS rn
      FROM public.knowledge_chunks c
      CROSS JOIN params p
      WHERE p.tsq IS NOT NULL
        AND numnode(p.tsq) > 0
        AND c.content_tsv @@ p.tsq
        AND (filter_source_types IS NULL OR c.source_type = ANY (filter_source_types))
        AND (filter_since IS NULL OR c.occurred_at >= filter_since)
        AND (filter_until IS NULL OR c.occurred_at < filter_until)
        AND (
          (c.user_id = match_user_id AND public.knowledge_source_visible(match_user_id, c.source_type, c.source_id))
          OR (c.source_type = 'note' AND EXISTS (
            SELECT 1 FROM shared s WHERE s.owner_user_id = c.user_id AND s.source_id = c.source_id))
        )
    ) kp
    WHERE kp.rn <= (SELECT p.per FROM params p)
    ORDER BY kp.kw DESC
    LIMIT (SELECT p.lim * 4 FROM params p)
  ),
  candidates AS (
    SELECT s.id FROM semantic s
    UNION
    SELECT k.id FROM keyword k
  ),
  -- Candidates come only from the two eligible pools above.
  scored AS (
    SELECT
      c.id, c.user_id, c.source_type, c.source_id, c.chunk_index, c.content, c.metadata, c.occurred_at,
      CASE WHEN query_embedding IS NULL OR c.embedding IS NULL THEN NULL::double precision
           ELSE (1 - (c.embedding <=> query_embedding))::double precision END AS sim,
      CASE WHEN p.tsq IS NULL OR numnode(p.tsq) = 0 THEN 0::double precision
           ELSE ts_rank_cd(c.content_tsv, p.tsq, 32)::double precision END AS kw,
      p.w
    FROM candidates cand
    JOIN public.knowledge_chunks c ON c.id = cand.id
    CROSS JOIN params p
  ),
  normalized AS (
    SELECT s.*,
      CASE WHEN max(s.kw) OVER () > 0 THEN s.kw / max(s.kw) OVER () ELSE 0::double precision END AS kw_norm
    FROM scored s
  ),
  ranked AS (
    SELECT n.*,
      CASE WHEN n.sim IS NULL THEN n.kw_norm ELSE n.w * n.sim + (1 - n.w) * n.kw_norm END AS blended
    FROM normalized n
    WHERE n.kw > 0 OR (n.sim IS NOT NULL AND n.sim >= coalesce(min_similarity, 0.2))
  ),
  capped AS (
    SELECT r.*,
      row_number() OVER (PARTITION BY r.user_id, r.source_type, r.source_id ORDER BY r.blended DESC, r.chunk_index) AS rn
    FROM ranked r
  )
  SELECT
    capped.id, capped.source_type, capped.source_id, capped.chunk_index, capped.content, capped.metadata, capped.occurred_at,
    capped.sim AS similarity,
    capped.kw AS keyword_rank,
    capped.blended AS score,
    capped.user_id AS owner_user_id
  FROM capped
  WHERE capped.rn <= (SELECT p.per FROM params p)
  ORDER BY capped.blended DESC, capped.occurred_at DESC NULLS LAST, capped.id
  LIMIT (SELECT p.lim FROM params p)
$function$;

DROP FUNCTION IF EXISTS public.match_related_knowledge(uuid, text, text, integer, text[], double precision);
CREATE OR REPLACE FUNCTION public.match_related_knowledge(
  match_user_id uuid,
  anchor_source_type text,
  anchor_source_id text,
  match_count integer DEFAULT 20,
  filter_source_types text[] DEFAULT NULL,
  min_similarity double precision DEFAULT 0.25
)
RETURNS TABLE (
  id uuid,
  source_type text,
  source_id text,
  chunk_index integer,
  content text,
  metadata jsonb,
  occurred_at timestamptz,
  similarity double precision,
  owner_user_id uuid
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $function$
  WITH shared AS MATERIALIZED (
    SELECT r.owner_user_id, r.source_id FROM public.knowledge_readable_shared_notes(match_user_id) r
  ),
  anchor AS (
    SELECT avg(a.embedding) AS embedding
    FROM public.knowledge_chunks a
    WHERE a.source_type = anchor_source_type
      AND a.source_id = anchor_source_id
      AND a.embedding IS NOT NULL
      AND (
        (a.user_id = match_user_id AND public.knowledge_source_visible(match_user_id, a.source_type, a.source_id))
        OR (a.source_type = 'note' AND EXISTS (
          SELECT 1 FROM shared s WHERE s.owner_user_id = a.user_id AND s.source_id = a.source_id))
      )
  ),
  pool AS (
    (SELECT c.id, c.user_id, c.source_type, c.source_id, c.chunk_index, c.content, c.metadata, c.occurred_at, c.embedding <=> anchor.embedding AS dist
     FROM public.knowledge_chunks c
     CROSS JOIN anchor
     WHERE anchor.embedding IS NOT NULL
       AND c.user_id = match_user_id
       AND c.embedding IS NOT NULL
       AND NOT (c.source_type = anchor_source_type AND c.source_id = anchor_source_id)
       AND (filter_source_types IS NULL OR c.source_type = ANY (filter_source_types))
       AND 1 - (c.embedding <=> anchor.embedding) >= coalesce(min_similarity, 0.25)
       AND public.knowledge_source_visible(match_user_id, c.source_type, c.source_id)
     ORDER BY c.embedding <=> anchor.embedding, c.id
     LIMIT LEAST(GREATEST(coalesce(match_count, 20), 1), 100))
    UNION ALL
    (SELECT c.id, c.user_id, c.source_type, c.source_id, c.chunk_index, c.content, c.metadata, c.occurred_at, c.embedding <=> anchor.embedding AS dist
     FROM public.knowledge_chunks c
     JOIN shared s ON s.owner_user_id = c.user_id AND s.source_id = c.source_id
     CROSS JOIN anchor
     WHERE anchor.embedding IS NOT NULL
       AND c.source_type = 'note'
       AND c.embedding IS NOT NULL
       AND NOT (c.source_type = anchor_source_type AND c.source_id = anchor_source_id)
       AND (filter_source_types IS NULL OR c.source_type = ANY (filter_source_types))
       AND 1 - (c.embedding <=> anchor.embedding) >= coalesce(min_similarity, 0.25)
     ORDER BY c.embedding <=> anchor.embedding, c.id
     LIMIT LEAST(GREATEST(coalesce(match_count, 20), 1), 100))
  )
  SELECT
    pool.id, pool.source_type, pool.source_id, pool.chunk_index, pool.content, pool.metadata, pool.occurred_at,
    (1 - pool.dist)::double precision AS similarity,
    pool.user_id AS owner_user_id
  FROM pool
  ORDER BY pool.dist, pool.id
  LIMIT LEAST(GREATEST(coalesce(match_count, 20), 1), 100)
$function$;

REVOKE ALL ON FUNCTION public.search_knowledge_chunks(uuid, vector, text, integer, text[], timestamptz, timestamptz, double precision, double precision, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.match_related_knowledge(uuid, text, text, integer, text[], double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_knowledge_chunks(uuid, vector, text, integer, text[], timestamptz, timestamptz, double precision, double precision, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.match_related_knowledge(uuid, text, text, integer, text[], double precision) TO service_role;
