-- Hand-drawn work alongside a note: sketches, and annotations over a PDF.
--
-- Deliberately a sibling table rather than a node inside `notes.content_json`.
-- The canonical note document is a strict allowlist validated on every write —
-- `assertOnlyKeys` on each node and mark, no image or drawing type — with hard
-- caps of 2.5 MB, 20,000 nodes and 48 levels of depth. An Excalidraw scene both
-- violates the allowlist and would eat the size ceiling on its own, and every
-- note would then pay the parse cost of a scene it does not have.
--
-- One drawing per note, which is what the tab in the editor offers. The unique
-- constraint is what makes the writer idempotent: it upserts on note_id.
--
-- `scene` holds Excalidraw's elements and appState. Binary files it references
-- (pasted images, and the rendered pages of an annotated PDF) live in Vercel
-- Blob under a per-user prefix, the same store the schedule uploader already
-- uses, because a base64 image in JSONB would blow past any sane row size.
--
-- `source_pdf_url` remembers the document being annotated so its pages can be
-- re-rendered without the user uploading it again. The PDF itself is never
-- rewritten: annotations are ordinary scene elements drawn over locked page
-- images, so the original stays intact.

CREATE TABLE IF NOT EXISTS public.note_drawings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  scene JSONB NOT NULL DEFAULT '{"elements":[],"appState":{}}'::jsonb,
  -- The annotated document, when this drawing is over a PDF.
  source_pdf_url TEXT,
  source_pdf_name TEXT,
  page_count INTEGER NOT NULL DEFAULT 0 CHECK (page_count >= 0),

  -- Optimistic concurrency, mirroring public.notes: a save carrying a stale
  -- version is refused rather than silently overwriting another tab.
  version BIGINT NOT NULL DEFAULT 1,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT note_drawings_note_fk
    FOREIGN KEY (note_id, user_id)
    REFERENCES public.notes(id, user_id)
    ON DELETE CASCADE,

  -- A scene is a drawing, not a document store.
  CONSTRAINT note_drawings_scene_size CHECK (pg_column_size(scene) <= 5 * 1024 * 1024)
);

-- The composite FK above needs a matching unique key on notes.
CREATE UNIQUE INDEX IF NOT EXISTS notes_id_user_id_key
  ON public.notes (id, user_id);

CREATE UNIQUE INDEX IF NOT EXISTS note_drawings_note_unique
  ON public.note_drawings (note_id);

CREATE INDEX IF NOT EXISTS idx_note_drawings_user
  ON public.note_drawings (user_id, updated_at DESC);

ALTER TABLE public.note_drawings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS note_drawings_select_own ON public.note_drawings;
CREATE POLICY note_drawings_select_own ON public.note_drawings
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS note_drawings_insert_own ON public.note_drawings;
CREATE POLICY note_drawings_insert_own ON public.note_drawings
  FOR INSERT WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS note_drawings_update_own ON public.note_drawings;
CREATE POLICY note_drawings_update_own ON public.note_drawings
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS note_drawings_delete_own ON public.note_drawings;
CREATE POLICY note_drawings_delete_own ON public.note_drawings
  FOR DELETE USING (auth.uid() = user_id);

-- Belt and braces beside the composite foreign key: a drawing may not be
-- attached to somebody else's note even if the FK were ever relaxed.
CREATE OR REPLACE FUNCTION public.enforce_note_drawing_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.notes n
    WHERE n.id = NEW.note_id AND n.user_id = NEW.user_id AND n.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'drawing is not attached to a note owned by the drawing owner'
      USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_note_drawings_ownership ON public.note_drawings;
CREATE TRIGGER trg_note_drawings_ownership
  BEFORE INSERT OR UPDATE OF note_id, user_id ON public.note_drawings
  FOR EACH ROW EXECUTE FUNCTION public.enforce_note_drawing_ownership();

DROP TRIGGER IF EXISTS trg_note_drawings_updated_at ON public.note_drawings;
CREATE TRIGGER trg_note_drawings_updated_at
  BEFORE UPDATE ON public.note_drawings
  FOR EACH ROW EXECUTE FUNCTION public.update_note_updated_at();
