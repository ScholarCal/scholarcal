-- Make the existing pgvector memory path real, user-scoped, and deduplicated.

ALTER TABLE public.user_memory
  ADD COLUMN IF NOT EXISTS content_hash text;

UPDATE public.user_memory
SET content_hash = encode(digest(category || E'\n' || content, 'sha256'), 'hex')
WHERE content_hash IS NULL;

DELETE FROM public.user_memory newer
USING public.user_memory older
WHERE newer.user_id = older.user_id
  AND newer.category = older.category
  AND newer.content_hash = older.content_hash
  AND (
    newer.created_at > older.created_at
    OR (newer.created_at = older.created_at AND newer.id > older.id)
  );

ALTER TABLE public.user_memory
  ALTER COLUMN content_hash SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS user_memory_owner_category_content_unique
  ON public.user_memory(user_id, category, content_hash);

CREATE OR REPLACE FUNCTION public.set_user_memory_content_hash()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, extensions
AS $$
BEGIN
  NEW.content_hash := encode(digest(NEW.category || E'\n' || NEW.content, 'sha256'), 'hex');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_memory_content_hash_trigger ON public.user_memory;
CREATE TRIGGER user_memory_content_hash_trigger
BEFORE INSERT OR UPDATE OF content, category ON public.user_memory
FOR EACH ROW EXECUTE FUNCTION public.set_user_memory_content_hash();

CREATE OR REPLACE FUNCTION public.match_user_memory(
  query_embedding vector(1536),
  match_user_id uuid,
  match_threshold double precision DEFAULT 0.3,
  match_count integer DEFAULT 5,
  filter_categories text[] DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  content text,
  category text,
  metadata jsonb,
  source text,
  created_at timestamptz,
  similarity double precision
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
STABLE
AS $$
BEGIN
  IF auth.uid() IS DISTINCT FROM match_user_id AND auth.role() <> 'service_role' THEN
    RAISE EXCEPTION 'Memory access is limited to its owner' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    memory.id,
    memory.content,
    memory.category,
    memory.metadata,
    memory.source,
    memory.created_at,
    1 - (memory.embedding <=> query_embedding) AS similarity
  FROM public.user_memory AS memory
  WHERE memory.user_id = match_user_id
    AND memory.embedding IS NOT NULL
    AND (memory.expires_at IS NULL OR memory.expires_at > now())
    AND (filter_categories IS NULL OR memory.category = ANY(filter_categories))
    AND 1 - (memory.embedding <=> query_embedding) >= match_threshold
  ORDER BY memory.embedding <=> query_embedding, memory.created_at DESC, memory.id
  LIMIT LEAST(GREATEST(match_count, 1), 50);
END;
$$;

REVOKE ALL ON FUNCTION public.match_user_memory(vector, uuid, double precision, integer, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.match_user_memory(vector, uuid, double precision, integer, text[]) TO authenticated, service_role;
