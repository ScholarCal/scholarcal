-- First-class ScholarCal notes. Rich editor state is stored as versioned
-- Tiptap JSON; LaTeX remains source text in inlineMath/blockMath nodes.

CREATE TABLE IF NOT EXISTS public.notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  title TEXT NOT NULL DEFAULT 'Untitled',
  content_json JSONB NOT NULL DEFAULT '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb,
  content_markdown TEXT,
  plain_text TEXT NOT NULL DEFAULT '',
  excerpt TEXT GENERATED ALWAYS AS (left(plain_text, 280)) STORED,
  schema_version INTEGER NOT NULL DEFAULT 1,
  version BIGINT NOT NULL DEFAULT 1,
  last_mutation_id UUID,

  course_id UUID REFERENCES public.study_courses(id) ON DELETE SET NULL,
  course_name TEXT,
  meeting_id UUID REFERENCES public.meeting_sessions(id) ON DELETE SET NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',

  source_provider TEXT NOT NULL DEFAULT 'scholarcal'
    CHECK (source_provider IN ('scholarcal', 'bettercampus', 'generic')),
  source_external_id TEXT,
  source_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ,

  is_pinned BOOLEAN NOT NULL DEFAULT false,
  archived_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT notes_id_user_unique UNIQUE (id, user_id),
  CONSTRAINT notes_title_length CHECK (char_length(title) BETWEEN 1 AND 300),
  CONSTRAINT notes_course_name_length CHECK (course_name IS NULL OR char_length(course_name) BETWEEN 1 AND 200),
  CONSTRAINT notes_source_external_id_length CHECK (source_external_id IS NULL OR char_length(source_external_id) BETWEEN 1 AND 500),
  CONSTRAINT notes_content_root_object CHECK (jsonb_typeof(content_json) = 'object'),
  CONSTRAINT notes_content_size CHECK (octet_length(content_json::text) <= 2500000),
  CONSTRAINT notes_markdown_size CHECK (content_markdown IS NULL OR octet_length(content_markdown) <= 2500000),
  CONSTRAINT notes_plain_text_size CHECK (octet_length(plain_text) <= 2500000),
  CONSTRAINT notes_source_metadata_object CHECK (jsonb_typeof(source_metadata) = 'object'),
  CONSTRAINT notes_source_metadata_size CHECK (octet_length(source_metadata::text) <= 64000),
  CONSTRAINT notes_schema_version_positive CHECK (schema_version > 0),
  CONSTRAINT notes_version_positive CHECK (version > 0),
  CONSTRAINT notes_tags_count CHECK (cardinality(tags) <= 50)
);

CREATE INDEX IF NOT EXISTS idx_notes_user_updated
  ON public.notes (user_id, is_pinned DESC, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notes_user_course_updated
  ON public.notes (user_id, course_id, updated_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notes_user_meeting
  ON public.notes (user_id, meeting_id)
  WHERE meeting_id IS NOT NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_user_external_source
  ON public.notes (user_id, source_provider, source_external_id)
  WHERE source_external_id IS NOT NULL AND deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_user_last_mutation
  ON public.notes (user_id, last_mutation_id)
  WHERE last_mutation_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.note_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  version BIGINT NOT NULL,
  title TEXT NOT NULL,
  content_json JSONB NOT NULL,
  content_markdown TEXT,
  plain_text TEXT NOT NULL DEFAULT '',
  schema_version INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL DEFAULT 'manual'
    CHECK (reason IN ('manual', 'checkpoint', 'import', 'before_restore')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT note_revisions_note_user_fk
    FOREIGN KEY (note_id, user_id)
    REFERENCES public.notes(id, user_id)
    ON DELETE CASCADE,
  CONSTRAINT note_revisions_note_version_unique UNIQUE (note_id, version),
  CONSTRAINT note_revisions_title_length CHECK (char_length(title) BETWEEN 1 AND 300),
  CONSTRAINT note_revisions_content_root_object CHECK (jsonb_typeof(content_json) = 'object'),
  CONSTRAINT note_revisions_content_size CHECK (octet_length(content_json::text) <= 2500000),
  CONSTRAINT note_revisions_markdown_size CHECK (content_markdown IS NULL OR octet_length(content_markdown) <= 2500000),
  CONSTRAINT note_revisions_plain_text_size CHECK (octet_length(plain_text) <= 2500000),
  CONSTRAINT note_revisions_schema_version_positive CHECK (schema_version > 0),
  CONSTRAINT note_revisions_version_positive CHECK (version > 0)
);

CREATE INDEX IF NOT EXISTS idx_note_revisions_note_version
  ON public.note_revisions (note_id, version DESC);

ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.note_revisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notes_select_own ON public.notes;
CREATE POLICY notes_select_own ON public.notes
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS notes_insert_own ON public.notes;
CREATE POLICY notes_insert_own ON public.notes
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS notes_update_own ON public.notes;
CREATE POLICY notes_update_own ON public.notes
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS notes_delete_own ON public.notes;
CREATE POLICY notes_delete_own ON public.notes
  FOR DELETE USING (auth.uid() = user_id);

DROP POLICY IF EXISTS note_revisions_select_own ON public.note_revisions;
CREATE POLICY note_revisions_select_own ON public.note_revisions
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS note_revisions_insert_own ON public.note_revisions;
CREATE POLICY note_revisions_insert_own ON public.note_revisions
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS note_revisions_delete_own ON public.note_revisions;
CREATE POLICY note_revisions_delete_own ON public.note_revisions
  FOR DELETE USING (auth.uid() = user_id);

-- The ordinary foreign keys preserve linked rows with ON DELETE SET NULL.
-- This trigger additionally prevents a caller from linking their note to a
-- course or meeting owned by another account.
CREATE OR REPLACE FUNCTION public.enforce_note_link_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.course_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.study_courses c
    WHERE c.id = NEW.course_id AND c.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'linked course is not owned by note owner' USING ERRCODE = '23503';
  END IF;

  IF NEW.meeting_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.meeting_sessions m
    WHERE m.id = NEW.meeting_id AND m.user_id = NEW.user_id
  ) THEN
    RAISE EXCEPTION 'linked meeting is not owned by note owner' USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notes_link_ownership ON public.notes;
CREATE TRIGGER trg_notes_link_ownership
  BEFORE INSERT OR UPDATE OF user_id, course_id, meeting_id ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_note_link_ownership();

CREATE OR REPLACE FUNCTION public.update_note_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notes_updated_at ON public.notes;
CREATE TRIGGER trg_notes_updated_at
  BEFORE UPDATE ON public.notes
  FOR EACH ROW EXECUTE FUNCTION public.update_note_updated_at();

-- Backfill the lecture-note records introduced before notes became a first-
-- class entity. The original Markdown remains byte-for-byte in
-- content_markdown; content_json is an editable paragraph bridge.
INSERT INTO public.notes (
  user_id,
  title,
  content_json,
  content_markdown,
  plain_text,
  schema_version,
  version,
  course_id,
  course_name,
  meeting_id,
  tags,
  source_provider,
  source_external_id,
  source_metadata,
  occurred_at,
  created_at,
  updated_at
)
SELECT
  m.user_id,
  left(m.title, 300),
  CASE
    WHEN COALESCE(s.summary_markdown, '') = '' THEN
      '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb
    ELSE
      jsonb_build_object(
        'type', 'doc',
        'content', jsonb_build_array(
          jsonb_build_object(
            'type', 'paragraph',
            'content', jsonb_build_array(
              jsonb_build_object('type', 'text', 'text', s.summary_markdown)
            )
          )
        )
      )
  END,
  NULLIF(s.summary_markdown, ''),
  COALESCE(s.summary_markdown, ''),
  1,
  1,
  (
    SELECT c.id
    FROM public.study_courses c
    WHERE c.user_id = m.user_id
      AND c.name = m.metadata ->> 'course_name'
    ORDER BY c.created_at ASC
    LIMIT 1
  ),
  NULLIF(left(COALESCE(m.metadata ->> 'course_name', ''), 200), ''),
  m.id,
  m.tags,
  CASE
    WHEN m.metadata ->> 'import_provider' IN ('scholarcal', 'bettercampus', 'generic')
      THEN m.metadata ->> 'import_provider'
    ELSE 'scholarcal'
  END,
  NULLIF(left(COALESCE(m.metadata ->> 'import_external_id', ''), 500), ''),
  jsonb_strip_nulls(jsonb_build_object(
    'legacy_backfill', true,
    'content_origin', m.metadata ->> 'content_origin',
    'import_fingerprint', m.metadata ->> 'import_fingerprint'
  )),
  m.started_at,
  m.created_at,
  COALESCE(s.updated_at, m.updated_at)
FROM public.meeting_sessions m
LEFT JOIN public.meeting_summaries s
  ON s.meeting_id = m.id AND s.user_id = m.user_id
WHERE m.metadata ->> 'kind' = 'lecture_note'
  AND m.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.notes n
    WHERE n.user_id = m.user_id AND n.meeting_id = m.id AND n.deleted_at IS NULL
  )
ON CONFLICT DO NOTHING;

-- Imports are durable checkpoints; ordinary autosaves intentionally do not
-- append a revision for each keystroke.
INSERT INTO public.note_revisions (
  note_id,
  user_id,
  version,
  title,
  content_json,
  content_markdown,
  plain_text,
  schema_version,
  reason,
  created_at
)
SELECT
  n.id,
  n.user_id,
  n.version,
  n.title,
  n.content_json,
  n.content_markdown,
  n.plain_text,
  n.schema_version,
  'import',
  n.created_at
FROM public.notes n
WHERE n.source_metadata ->> 'legacy_backfill' = 'true'
ON CONFLICT (note_id, version) DO NOTHING;
