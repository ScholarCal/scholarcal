-- Knowledge index: semantic + keyword retrieval over a user's meetings
-- (summaries + transcripts), notes, calendar events and email (KNW-001..005,
-- API-012..013 in docs/spec/agent-planning-integrations.md).
--
-- * public.knowledge_chunks holds embedded text chunks (text-embedding-3-small,
--   1536 dims, the model lib/memory/rag.ts already uses) plus a generated
--   tsvector so exact names match even when the embedding misses them.
-- * public.knowledge_index_queue is a dirty-source set filled by triggers on
--   the source tables. Nothing polls it: the app drains a user's entries when
--   that user's agent searches, after meeting processing, and in the one-off
--   backfill (scripts/backfillKnowledge.ts). Triggers cover every writer
--   (sync workers, Canvas import, assistant, public API) without app hooks.
-- * Search RPCs are service-role only and take an explicit owner id: the
--   API-key routes run on the service-role client where RLS is off.
--
-- Additive and idempotent: IF NOT EXISTS / OR REPLACE / DROP ... IF EXISTS
-- throughout; triggers are only attached to source tables that exist.

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_type text NOT NULL
    CONSTRAINT knowledge_chunks_source_type_check
    CHECK (source_type IN ('meeting_summary', 'meeting_transcript', 'note', 'calendar_event', 'email')),
  source_id text NOT NULL,
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  content text NOT NULL,
  content_hash text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz,
  embedding vector(1536),
  embedded_at timestamptz,
  content_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english'::regconfig, coalesce(metadata ->> 'title', '') || ' ' || content)
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT knowledge_chunks_source_chunk_key UNIQUE (user_id, source_type, source_id, chunk_index)
);

COMMENT ON TABLE public.knowledge_chunks IS
  'Embedded chunks of a user''s meetings, notes, events and email for agent retrieval. Written by the service role only (lib/knowledge/indexer.ts).';

CREATE INDEX IF NOT EXISTS knowledge_chunks_user_source_idx
  ON public.knowledge_chunks (user_id, source_type);
CREATE INDEX IF NOT EXISTS knowledge_chunks_user_occurred_idx
  ON public.knowledge_chunks (user_id, occurred_at);
CREATE INDEX IF NOT EXISTS knowledge_chunks_content_tsv_idx
  ON public.knowledge_chunks USING gin (content_tsv);
CREATE INDEX IF NOT EXISTS knowledge_chunks_meeting_idx
  ON public.knowledge_chunks (user_id, (metadata ->> 'meeting_id'))
  WHERE metadata ? 'meeting_id';

-- HNSW needs pgvector >= 0.5.0 (production runs 0.8.0); older builds get ivfflat.
DO $$
DECLARE
  v_version text;
BEGIN
  SELECT extversion INTO v_version FROM pg_extension WHERE extname = 'vector';
  IF v_version IS NOT NULL
     AND string_to_array(regexp_replace(v_version, '[^0-9.].*$', ''), '.')::int[] >= ARRAY[0, 5, 0] THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_hnsw_idx ON public.knowledge_chunks USING hnsw (embedding vector_cosine_ops)';
  ELSE
    EXECUTE 'CREATE INDEX IF NOT EXISTS knowledge_chunks_embedding_ivfflat_idx ON public.knowledge_chunks USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100)';
  END IF;
END $$;

ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS knowledge_chunks_owner_select ON public.knowledge_chunks;
CREATE POLICY knowledge_chunks_owner_select ON public.knowledge_chunks
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON TABLE public.knowledge_chunks FROM PUBLIC;
REVOKE ALL ON TABLE public.knowledge_chunks FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.knowledge_chunks FROM authenticated;
GRANT SELECT ON TABLE public.knowledge_chunks TO authenticated;
GRANT ALL ON TABLE public.knowledge_chunks TO service_role;

-- Dirty-source set. No FK to auth.users on purpose: account deletion cascades
-- into the source tables, whose triggers enqueue rows for the user being
-- deleted; an FK checked at end of statement would make that deletion fail.
-- Orphans are harmless (the source loads as missing and the entry is dropped).
CREATE TABLE IF NOT EXISTS public.knowledge_index_queue (
  user_id uuid NOT NULL,
  source_type text NOT NULL
    CONSTRAINT knowledge_index_queue_source_type_check
    CHECK (source_type IN ('meeting_summary', 'meeting_transcript', 'note', 'calendar_event', 'email')),
  source_id text NOT NULL,
  enqueued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  -- A worker's claim on the entry. Every enqueue (a source write) voids it, and
  -- knowledge_apply_source only writes for the current token, so a worker
  -- holding an older snapshot of the source can never overwrite a newer one.
  claim_token uuid,
  claimed_at timestamptz,
  -- Failed entries are retried with backoff (never dropped): a drain only
  -- claims entries whose next attempt is due. A new enqueue makes it due now.
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, source_type, source_id)
);

ALTER TABLE public.knowledge_index_queue ADD COLUMN IF NOT EXISTS claim_token uuid;
ALTER TABLE public.knowledge_index_queue ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
ALTER TABLE public.knowledge_index_queue ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE INDEX IF NOT EXISTS knowledge_index_queue_due_idx
  ON public.knowledge_index_queue (next_attempt_at, enqueued_at);
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_index_queue_claim_token_idx
  ON public.knowledge_index_queue (claim_token)
  WHERE claim_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS knowledge_index_queue_enqueued_idx
  ON public.knowledge_index_queue (enqueued_at);

ALTER TABLE public.knowledge_index_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.knowledge_index_queue FROM PUBLIC;
REVOKE ALL ON TABLE public.knowledge_index_queue FROM anon, authenticated;
GRANT ALL ON TABLE public.knowledge_index_queue TO service_role;

CREATE OR REPLACE FUNCTION public.knowledge_enqueue_source(p_user_id uuid, p_source_type text, p_source_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_source_id IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO public.knowledge_index_queue (user_id, source_type, source_id, enqueued_at, attempts, last_error, claim_token, claimed_at, next_attempt_at)
  VALUES (p_user_id, p_source_type, p_source_id, clock_timestamp(), 0, NULL, NULL, NULL, clock_timestamp())
  ON CONFLICT (user_id, source_type, source_id)
  DO UPDATE SET enqueued_at = EXCLUDED.enqueued_at, attempts = 0, last_error = NULL, claim_token = NULL, claimed_at = NULL, next_attempt_at = EXCLUDED.next_attempt_at;
END;
$function$;

-- One row-level trigger function for every single-row source. Enqueue failure
-- must never fail the user's write, so it is caught and downgraded to a warning.
-- An UPDATE enqueues the OLD row as well as the NEW one: when the owner or a
-- key column changes, the old (user, source) entry is what removes the stale
-- chunks; when nothing key-like changed both resolve to the same entry.
CREATE OR REPLACE FUNCTION public.knowledge_enqueue_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  r record;
  pass integer;
BEGIN
  FOR pass IN 1..2 LOOP
    IF pass = 1 THEN
      IF TG_OP = 'DELETE' THEN
        r := OLD;
      ELSE
        r := NEW;
      END IF;
    ELSE
      EXIT WHEN TG_OP <> 'UPDATE';
      r := OLD;
    END IF;
    BEGIN
      CASE TG_TABLE_NAME
        WHEN 'notes' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'note', r.id::text);
        WHEN 'user_events' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'calendar_event', r.id::text);
        WHEN 'meeting_summaries' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_summary', r.meeting_id::text);
          -- A meeting note is indexed minus its meeting summary (NoteSource).
          PERFORM public.knowledge_enqueue_source(n.user_id, 'note', n.id::text)
          FROM public.notes n
          WHERE n.user_id = r.user_id AND n.meeting_id = r.meeting_id;
        WHEN 'meeting_sessions' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_summary', r.id::text);
          PERFORM public.knowledge_enqueue_source(r.user_id, 'meeting_transcript', r.id::text);
        WHEN 'sent_emails' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'email', 'sent:' || r.id::text);
        WHEN 'inbox_messages' THEN
          PERFORM public.knowledge_enqueue_source(r.user_id, 'email', 'inbox:' || r.id::text);
        ELSE
          NULL;
      END CASE;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'knowledge index enqueue skipped for %: %', TG_TABLE_NAME, SQLERRM;
    END;
  END LOOP;
  RETURN NULL;
END;
$function$;

-- Transcript segments arrive in bulk (live sync, batch transcription), so they
-- are enqueued once per statement and per meeting, not once per segment.
CREATE OR REPLACE FUNCTION public.knowledge_enqueue_transcript_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  BEGIN
    INSERT INTO public.knowledge_index_queue (user_id, source_type, source_id, enqueued_at, attempts, last_error, claim_token, claimed_at, next_attempt_at)
    SELECT changed.user_id, 'meeting_transcript', changed.meeting_id::text, clock_timestamp(), 0, NULL, NULL, NULL, clock_timestamp()
    FROM (SELECT DISTINCT changed_rows.user_id, changed_rows.meeting_id FROM changed_rows) AS changed
    WHERE changed.user_id IS NOT NULL AND changed.meeting_id IS NOT NULL
    ON CONFLICT (user_id, source_type, source_id)
    DO UPDATE SET enqueued_at = EXCLUDED.enqueued_at, attempts = 0, last_error = NULL, claim_token = NULL, claimed_at = NULL, next_attempt_at = EXCLUDED.next_attempt_at;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'knowledge index enqueue skipped for transcript segments: %', SQLERRM;
  END;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.knowledge_enqueue_source(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.knowledge_enqueue_row_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.knowledge_enqueue_transcript_changes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.knowledge_enqueue_source(uuid, text, text) TO service_role;

-- Shared-calendar access changes (leaving/joining a calendar, accepting an
-- invitation, a calendar changing owner or being deleted) change which of a
-- user's events CalendarEventSource may index, so they enqueue the affected
-- events: the re-index then drops chunks the user can no longer read. Search
-- also filters by current access at query time, so revocation is immediate.
CREATE OR REPLACE FUNCTION public.knowledge_enqueue_calendar_access_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  r record;
  pass integer;
BEGIN
  FOR pass IN 1..2 LOOP
    IF pass = 1 THEN
      IF TG_OP = 'DELETE' THEN
        r := OLD;
      ELSE
        r := NEW;
      END IF;
    ELSE
      EXIT WHEN TG_OP <> 'UPDATE';
      r := OLD;
    END IF;
    BEGIN
      IF TG_TABLE_NAME = 'shared_calendar_members' THEN
        PERFORM public.knowledge_enqueue_source(e.user_id, 'calendar_event', e.id::text)
        FROM public.user_events e
        WHERE e.user_id = r.user_id AND e.shared_calendar_id = r.calendar_id;
      ELSIF TG_TABLE_NAME = 'shared_calendars' THEN
        PERFORM public.knowledge_enqueue_source(e.user_id, 'calendar_event', e.id::text)
        FROM public.user_events e
        WHERE e.shared_calendar_id = r.id;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'knowledge index enqueue skipped for %: %', TG_TABLE_NAME, SQLERRM;
    END;
  END LOOP;
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.knowledge_enqueue_calendar_access_change() FROM PUBLIC, anon, authenticated;

-- UPDATE guards list every column a source adapter in lib/knowledge/sources.ts
-- reads (selected or filtered on), so metadata-only edits (tags, archive,
-- all-day, calendar, sender...) re-index too, while unrelated writes (pins,
-- read flags, reminders, sync bookkeeping) do not. TC-KNW-MIG-08 enforces it.
DO $$
BEGIN
  IF to_regclass('public.notes') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_notes_insert ON public.notes;
    CREATE TRIGGER knowledge_enqueue_notes_insert
      AFTER INSERT OR DELETE ON public.notes
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_row_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_notes_update ON public.notes;
    CREATE TRIGGER knowledge_enqueue_notes_update
      AFTER UPDATE ON public.notes
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.title IS DISTINCT FROM NEW.title
        OR OLD.plain_text IS DISTINCT FROM NEW.plain_text
        OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
        OR OLD.meeting_id IS DISTINCT FROM NEW.meeting_id
        OR OLD.occurred_at IS DISTINCT FROM NEW.occurred_at
        OR OLD.course_name IS DISTINCT FROM NEW.course_name
        OR OLD.tags IS DISTINCT FROM NEW.tags
        OR OLD.archived_at IS DISTINCT FROM NEW.archived_at
        -- updated_at is only indexed as the date of a note without occurred_at.
        OR (NEW.occurred_at IS NULL AND OLD.updated_at IS DISTINCT FROM NEW.updated_at))
      EXECUTE FUNCTION public.knowledge_enqueue_row_change();
  END IF;

  IF to_regclass('public.user_events') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_user_events_insert ON public.user_events;
    CREATE TRIGGER knowledge_enqueue_user_events_insert
      AFTER INSERT OR DELETE ON public.user_events
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_row_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_user_events_update ON public.user_events;
    CREATE TRIGGER knowledge_enqueue_user_events_update
      AFTER UPDATE ON public.user_events
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.title IS DISTINCT FROM NEW.title
        OR OLD.description IS DISTINCT FROM NEW.description
        OR OLD.location IS DISTINCT FROM NEW.location
        OR OLD.start_time IS DISTINCT FROM NEW.start_time
        OR OLD.end_time IS DISTINCT FROM NEW.end_time
        OR OLD.all_day IS DISTINCT FROM NEW.all_day
        OR OLD.kind IS DISTINCT FROM NEW.kind
        OR OLD.shared_calendar_id IS DISTINCT FROM NEW.shared_calendar_id
        OR OLD.status IS DISTINCT FROM NEW.status)
      EXECUTE FUNCTION public.knowledge_enqueue_row_change();
  END IF;

  IF to_regclass('public.meeting_summaries') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_meeting_summaries_insert ON public.meeting_summaries;
    CREATE TRIGGER knowledge_enqueue_meeting_summaries_insert
      AFTER INSERT OR DELETE ON public.meeting_summaries
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_row_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_meeting_summaries_update ON public.meeting_summaries;
    CREATE TRIGGER knowledge_enqueue_meeting_summaries_update
      AFTER UPDATE ON public.meeting_summaries
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.meeting_id IS DISTINCT FROM NEW.meeting_id
        OR OLD.headline IS DISTINCT FROM NEW.headline
        OR OLD.summary_markdown IS DISTINCT FROM NEW.summary_markdown
        OR OLD.decisions IS DISTINCT FROM NEW.decisions
        OR OLD.risks IS DISTINCT FROM NEW.risks)
      EXECUTE FUNCTION public.knowledge_enqueue_row_change();
  END IF;

  IF to_regclass('public.meeting_sessions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_meeting_sessions_delete ON public.meeting_sessions;
    CREATE TRIGGER knowledge_enqueue_meeting_sessions_delete
      AFTER DELETE ON public.meeting_sessions
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_row_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_meeting_sessions_update ON public.meeting_sessions;
    CREATE TRIGGER knowledge_enqueue_meeting_sessions_update
      AFTER UPDATE ON public.meeting_sessions
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.title IS DISTINCT FROM NEW.title
        OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
        OR OLD.started_at IS DISTINCT FROM NEW.started_at)
      EXECUTE FUNCTION public.knowledge_enqueue_row_change();
  END IF;

  IF to_regclass('public.meeting_transcript_segments') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_transcript_insert ON public.meeting_transcript_segments;
    CREATE TRIGGER knowledge_enqueue_transcript_insert
      AFTER INSERT ON public.meeting_transcript_segments
      REFERENCING NEW TABLE AS changed_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.knowledge_enqueue_transcript_changes();
    DROP TRIGGER IF EXISTS knowledge_enqueue_transcript_update ON public.meeting_transcript_segments;
    CREATE TRIGGER knowledge_enqueue_transcript_update
      AFTER UPDATE ON public.meeting_transcript_segments
      REFERENCING NEW TABLE AS changed_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.knowledge_enqueue_transcript_changes();
    DROP TRIGGER IF EXISTS knowledge_enqueue_transcript_delete ON public.meeting_transcript_segments;
    CREATE TRIGGER knowledge_enqueue_transcript_delete
      AFTER DELETE ON public.meeting_transcript_segments
      REFERENCING OLD TABLE AS changed_rows
      FOR EACH STATEMENT EXECUTE FUNCTION public.knowledge_enqueue_transcript_changes();
  END IF;

  IF to_regclass('public.sent_emails') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_sent_emails ON public.sent_emails;
    DROP TRIGGER IF EXISTS knowledge_enqueue_sent_emails_insert ON public.sent_emails;
    CREATE TRIGGER knowledge_enqueue_sent_emails_insert
      AFTER INSERT OR DELETE ON public.sent_emails
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_row_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_sent_emails_update ON public.sent_emails;
    CREATE TRIGGER knowledge_enqueue_sent_emails_update
      AFTER UPDATE ON public.sent_emails
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.provider IS DISTINCT FROM NEW.provider
        OR OLD.recipient_to IS DISTINCT FROM NEW.recipient_to
        OR OLD.recipient_cc IS DISTINCT FROM NEW.recipient_cc
        OR OLD.subject IS DISTINCT FROM NEW.subject
        OR OLD.body_preview IS DISTINCT FROM NEW.body_preview
        OR OLD.sent_at IS DISTINCT FROM NEW.sent_at)
      EXECUTE FUNCTION public.knowledge_enqueue_row_change();
  END IF;

  IF to_regclass('public.inbox_messages') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_inbox_messages_insert ON public.inbox_messages;
    CREATE TRIGGER knowledge_enqueue_inbox_messages_insert
      AFTER INSERT OR DELETE ON public.inbox_messages
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_row_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_inbox_messages_update ON public.inbox_messages;
    CREATE TRIGGER knowledge_enqueue_inbox_messages_update
      AFTER UPDATE ON public.inbox_messages
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.provider IS DISTINCT FROM NEW.provider
        OR OLD.thread_id IS DISTINCT FROM NEW.thread_id
        OR OLD.from_email IS DISTINCT FROM NEW.from_email
        OR OLD.from_name IS DISTINCT FROM NEW.from_name
        OR OLD.to_emails IS DISTINCT FROM NEW.to_emails
        OR OLD.subject IS DISTINCT FROM NEW.subject
        OR OLD.snippet IS DISTINCT FROM NEW.snippet
        OR OLD.body_preview IS DISTINCT FROM NEW.body_preview
        OR OLD.ai_summary IS DISTINCT FROM NEW.ai_summary
        OR OLD.received_at IS DISTINCT FROM NEW.received_at
        OR OLD.is_stale IS DISTINCT FROM NEW.is_stale)
      EXECUTE FUNCTION public.knowledge_enqueue_row_change();
  END IF;

  IF to_regclass('public.shared_calendar_members') IS NOT NULL AND to_regclass('public.user_events') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_shared_calendar_members_insert ON public.shared_calendar_members;
    CREATE TRIGGER knowledge_enqueue_shared_calendar_members_insert
      AFTER INSERT OR DELETE ON public.shared_calendar_members
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_calendar_access_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_shared_calendar_members_update ON public.shared_calendar_members;
    CREATE TRIGGER knowledge_enqueue_shared_calendar_members_update
      AFTER UPDATE ON public.shared_calendar_members
      FOR EACH ROW
      WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id
        OR OLD.calendar_id IS DISTINCT FROM NEW.calendar_id
        OR OLD.accepted_at IS DISTINCT FROM NEW.accepted_at)
      EXECUTE FUNCTION public.knowledge_enqueue_calendar_access_change();
  END IF;

  IF to_regclass('public.shared_calendars') IS NOT NULL AND to_regclass('public.user_events') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS knowledge_enqueue_shared_calendars_delete ON public.shared_calendars;
    CREATE TRIGGER knowledge_enqueue_shared_calendars_delete
      AFTER DELETE ON public.shared_calendars
      FOR EACH ROW EXECUTE FUNCTION public.knowledge_enqueue_calendar_access_change();
    DROP TRIGGER IF EXISTS knowledge_enqueue_shared_calendars_update ON public.shared_calendars;
    CREATE TRIGGER knowledge_enqueue_shared_calendars_update
      AFTER UPDATE ON public.shared_calendars
      FOR EACH ROW
      WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id)
      EXECUTE FUNCTION public.knowledge_enqueue_calendar_access_change();
  END IF;
END $$;

-- Index writes are compare-and-set against the queue entry's claim token
-- (KNW-004): a worker claims entries, loads the sources, embeds, and then
-- knowledge_apply_source replaces a source's chunks in one transaction only if
-- the entry still carries its token. A source write in the meantime re-enqueues
-- (voiding the token), so the stale write is refused and the entry stays
-- queued for the next drain. Leases only keep workers from duplicating work.

-- Claim up to p_limit due entries (oldest first) for a drain. Entries that
-- failed before are claimed again once their backoff has elapsed: there is no
-- attempt cap, so a source is never silently dropped from the index.
CREATE OR REPLACE FUNCTION public.knowledge_claim_queue(
  p_user_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_lease_seconds integer DEFAULT 300
)
RETURNS TABLE (user_id uuid, source_type text, source_id text, claim_token uuid, attempts integer)
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
  WITH due AS (
    SELECT q.user_id, q.source_type, q.source_id
    FROM public.knowledge_index_queue q
    WHERE (p_user_id IS NULL OR q.user_id = p_user_id)
      AND q.next_attempt_at <= clock_timestamp()
      AND (q.claimed_at IS NULL
        OR q.claimed_at < clock_timestamp() - make_interval(secs => GREATEST(coalesce(p_lease_seconds, 300), 1)))
    ORDER BY q.next_attempt_at, q.enqueued_at
    LIMIT LEAST(GREATEST(coalesce(p_limit, 50), 1), 500)
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.knowledge_index_queue q
  SET claim_token = gen_random_uuid(), claimed_at = clock_timestamp()
  FROM due
  WHERE q.user_id = due.user_id AND q.source_type = due.source_type AND q.source_id = due.source_id
  RETURNING q.user_id, q.source_type, q.source_id, q.claim_token, q.attempts
$function$;

-- Claim specific sources (backfill, orphan removal): enqueue them if absent and
-- take a fresh token either way. Taking over another worker's token is safe:
-- that worker's write is then refused, and this one loads after claiming.
CREATE OR REPLACE FUNCTION public.knowledge_claim_sources(
  p_user_id uuid,
  p_source_type text,
  p_source_ids text[]
)
RETURNS TABLE (source_id text, claim_token uuid)
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
  INSERT INTO public.knowledge_index_queue AS q (user_id, source_type, source_id, enqueued_at, attempts, last_error, claim_token, claimed_at)
  SELECT p_user_id, p_source_type, ids.id, clock_timestamp(), 0, NULL, gen_random_uuid(), clock_timestamp()
  FROM (SELECT DISTINCT unnest(p_source_ids) AS id) ids
  WHERE p_user_id IS NOT NULL AND ids.id IS NOT NULL
  ON CONFLICT (user_id, source_type, source_id)
  DO UPDATE SET claim_token = EXCLUDED.claim_token, claimed_at = EXCLUDED.claimed_at
  RETURNING q.source_id, q.claim_token
$function$;

-- Replace one source's chunks atomically, iff the caller still holds the
-- entry's claim. p_chunk_count = how many chunks the source has now (0 = gone):
-- chunks at or past it are deleted. p_chunks holds the new/changed chunks
-- (embedding as a JSON number array); a null embedding means "metadata only" and keeps the stored vector, but only
-- when the stored chunk has the same content hash. Returns false (and writes
-- nothing) when the claim was voided by a newer source write.
CREATE OR REPLACE FUNCTION public.knowledge_apply_source(
  p_user_id uuid,
  p_source_type text,
  p_source_id text,
  p_claim_token uuid,
  p_chunk_count integer,
  p_chunks jsonb DEFAULT '[]'::jsonb
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $function$
BEGIN
  IF p_claim_token IS NULL THEN
    RETURN false;
  END IF;
  PERFORM 1
  FROM public.knowledge_index_queue q
  WHERE q.user_id = p_user_id
    AND q.source_type = p_source_type
    AND q.source_id = p_source_id
    AND q.claim_token = p_claim_token
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  DELETE FROM public.knowledge_chunks c
  WHERE c.user_id = p_user_id
    AND c.source_type = p_source_type
    AND c.source_id = p_source_id
    AND c.chunk_index >= GREATEST(coalesce(p_chunk_count, 0), 0);

  INSERT INTO public.knowledge_chunks AS c
    (user_id, source_type, source_id, chunk_index, content, content_hash, metadata, occurred_at, embedding, embedded_at, updated_at)
  SELECT p_user_id, p_source_type, p_source_id, x.chunk_index, x.content, x.content_hash, coalesce(x.metadata, '{}'::jsonb), x.occurred_at,
    -- JSON number array -> real[] -> vector (keeps element order).
    CASE WHEN jsonb_typeof(x.embedding) = 'array' THEN translate(x.embedding::text, '[]', '{}')::real[]::vector END,
    CASE WHEN jsonb_typeof(x.embedding) = 'array' THEN now() END,
    now()
  FROM jsonb_to_recordset(coalesce(p_chunks, '[]'::jsonb))
    AS x(chunk_index integer, content text, content_hash text, metadata jsonb, occurred_at timestamptz, embedding jsonb)
  WHERE x.chunk_index >= 0 AND x.chunk_index < coalesce(p_chunk_count, 0)
  ON CONFLICT (user_id, source_type, source_id, chunk_index) DO UPDATE SET
    content = EXCLUDED.content,
    content_hash = EXCLUDED.content_hash,
    metadata = EXCLUDED.metadata,
    occurred_at = EXCLUDED.occurred_at,
    embedding = CASE WHEN EXCLUDED.embedding IS NOT NULL THEN EXCLUDED.embedding
                     WHEN c.content_hash = EXCLUDED.content_hash THEN c.embedding END,
    embedded_at = CASE WHEN EXCLUDED.embedding IS NOT NULL THEN EXCLUDED.embedded_at
                       WHEN c.content_hash = EXCLUDED.content_hash THEN c.embedded_at END,
    updated_at = now();

  DELETE FROM public.knowledge_index_queue q
  WHERE q.user_id = p_user_id
    AND q.source_type = p_source_type
    AND q.source_id = p_source_id
    AND q.claim_token = p_claim_token;
  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.knowledge_claim_queue(uuid, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.knowledge_claim_sources(uuid, text, text[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.knowledge_apply_source(uuid, text, text, uuid, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.knowledge_claim_queue(uuid, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.knowledge_claim_sources(uuid, text, text[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.knowledge_apply_source(uuid, text, text, uuid, integer, jsonb) TO service_role;

-- Whether the owner may currently read a source (checked at query time, so
-- losing access hides chunks immediately, before any re-index). Only calendar
-- events can lose access: an event in a shared calendar is readable while the
-- owner owns that calendar or is an accepted member, exactly as
-- lib/sharedCalendars/access.ts decides; a personal event, only by its owner.
CREATE OR REPLACE FUNCTION public.knowledge_source_visible(p_user_id uuid, p_source_type text, p_source_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  SELECT p_source_type IS DISTINCT FROM 'calendar_event' OR EXISTS (
    SELECT 1
    FROM public.user_events e
    WHERE e.id = CASE WHEN p_source_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_source_id::uuid END
      AND e.user_id = p_user_id
      AND (e.shared_calendar_id IS NULL
        OR EXISTS (SELECT 1 FROM public.shared_calendars sc WHERE sc.id = e.shared_calendar_id AND sc.owner_id = p_user_id)
        OR EXISTS (
          SELECT 1 FROM public.shared_calendar_members m
          WHERE m.calendar_id = e.shared_calendar_id AND m.user_id = p_user_id AND m.accepted_at IS NOT NULL))
  )
$function$;

REVOKE ALL ON FUNCTION public.knowledge_source_visible(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.knowledge_source_visible(uuid, text, text) TO service_role;

-- Hybrid retrieval: semantic candidates (HNSW, cosine) UNION keyword
-- candidates (GIN, websearch syntax), each pooled at 4x the limit, then
-- blended: score = w * similarity + (1 - w) * keyword_rank / max(keyword_rank).
-- Keyword terms are OR-ed (any term matches) unless the query uses quotes or
-- -exclusions.
-- A chunk qualifies on similarity >= min_similarity OR any keyword hit, so an
-- exact name ("Golden") is found even when its embedding is not close.
-- query_embedding NULL = keyword-only (embedding provider unavailable).
-- Diversity: at most max_per_source chunks per source, applied in SQL before
-- every limit (both candidate pools and the final page), so one long
-- transcript cannot fill the page and push every other source out.
DROP FUNCTION IF EXISTS public.search_knowledge_chunks(uuid, vector, text, integer, text[], timestamptz, timestamptz, double precision, double precision);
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
  score double precision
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
           -- Quoted phrases and -exclusions keep web-search (AND) semantics.
           WHEN query_text ~ '"' OR query_text ~ '(^|\s)-\S' THEN websearch_to_tsquery('english'::regconfig, query_text)
           -- A plain question matches on ANY of its terms; ts_rank_cd rewards
           -- chunks matching more of them. AND would almost never match a
           -- natural-language question.
           ELSE replace(websearch_to_tsquery('english'::regconfig, query_text)::text, ' & ', ' | ')::tsquery END AS tsq,
      LEAST(GREATEST(coalesce(semantic_weight, 0.7), 0), 1)::double precision AS w
  ),
  -- Nearest chunks via the vector index (a wide pool, so the per-source cap
  -- below still leaves lim * 4 diverse candidates).
  semantic_pool AS (
    SELECT c.id, c.source_type, c.source_id, c.chunk_index, c.embedding <=> query_embedding AS dist
    FROM public.knowledge_chunks c
    WHERE query_embedding IS NOT NULL
      AND c.user_id = match_user_id
      AND c.embedding IS NOT NULL
      AND (filter_source_types IS NULL OR c.source_type = ANY (filter_source_types))
      AND (filter_since IS NULL OR c.occurred_at >= filter_since)
      AND (filter_until IS NULL OR c.occurred_at < filter_until)
      AND public.knowledge_source_visible(match_user_id, c.source_type, c.source_id)
    ORDER BY c.embedding <=> query_embedding
    LIMIT (SELECT LEAST(p.lim * 20, 1000) FROM params p)
  ),
  semantic AS (
    SELECT sp.id
    FROM (
      SELECT s.id, s.dist,
        row_number() OVER (PARTITION BY s.source_type, s.source_id ORDER BY s.dist, s.chunk_index) AS rn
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
        row_number() OVER (PARTITION BY c.source_type, c.source_id ORDER BY ts_rank_cd(c.content_tsv, p.tsq, 32) DESC, c.chunk_index) AS rn
      FROM public.knowledge_chunks c
      CROSS JOIN params p
      WHERE p.tsq IS NOT NULL
        AND numnode(p.tsq) > 0
        AND c.user_id = match_user_id
        AND c.content_tsv @@ p.tsq
        AND (filter_source_types IS NULL OR c.source_type = ANY (filter_source_types))
        AND (filter_since IS NULL OR c.occurred_at >= filter_since)
        AND (filter_until IS NULL OR c.occurred_at < filter_until)
        AND public.knowledge_source_visible(match_user_id, c.source_type, c.source_id)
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
  scored AS (
    SELECT
      c.id, c.source_type, c.source_id, c.chunk_index, c.content, c.metadata, c.occurred_at,
      CASE WHEN query_embedding IS NULL OR c.embedding IS NULL THEN NULL::double precision
           ELSE (1 - (c.embedding <=> query_embedding))::double precision END AS sim,
      CASE WHEN p.tsq IS NULL OR numnode(p.tsq) = 0 THEN 0::double precision
           ELSE ts_rank_cd(c.content_tsv, p.tsq, 32)::double precision END AS kw,
      p.w
    FROM candidates cand
    JOIN public.knowledge_chunks c ON c.id = cand.id
    CROSS JOIN params p
    WHERE c.user_id = match_user_id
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
      row_number() OVER (PARTITION BY r.source_type, r.source_id ORDER BY r.blended DESC, r.chunk_index) AS rn
    FROM ranked r
  )
  SELECT
    capped.id, capped.source_type, capped.source_id, capped.chunk_index, capped.content, capped.metadata, capped.occurred_at,
    capped.sim AS similarity,
    capped.kw AS keyword_rank,
    capped.blended AS score
  FROM capped
  WHERE capped.rn <= (SELECT p.per FROM params p)
  ORDER BY capped.blended DESC, capped.occurred_at DESC NULLS LAST, capped.id
  LIMIT (SELECT p.lim FROM params p)
$function$;

-- "What else is this related to": nearest chunks from OTHER sources to the
-- mean embedding of the anchor source's chunks.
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
  similarity double precision
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions, pg_temp
AS $function$
  WITH anchor AS (
    SELECT avg(a.embedding) AS embedding
    FROM public.knowledge_chunks a
    WHERE a.user_id = match_user_id
      AND a.source_type = anchor_source_type
      AND a.source_id = anchor_source_id
      AND a.embedding IS NOT NULL
      AND public.knowledge_source_visible(match_user_id, a.source_type, a.source_id)
  )
  SELECT
    c.id, c.source_type, c.source_id, c.chunk_index, c.content, c.metadata, c.occurred_at,
    (1 - (c.embedding <=> anchor.embedding))::double precision AS similarity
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
  LIMIT LEAST(GREATEST(coalesce(match_count, 20), 1), 100)
$function$;

REVOKE ALL ON FUNCTION public.search_knowledge_chunks(uuid, vector, text, integer, text[], timestamptz, timestamptz, double precision, double precision, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.match_related_knowledge(uuid, text, text, integer, text[], double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_knowledge_chunks(uuid, vector, text, integer, text[], timestamptz, timestamptz, double precision, double precision, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.match_related_knowledge(uuid, text, text, integer, text[], double precision) TO service_role;
