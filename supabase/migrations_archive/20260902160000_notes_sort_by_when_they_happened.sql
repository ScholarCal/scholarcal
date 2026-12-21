-- Order the workspace by when a note is *about*, not when it was last touched.
--
-- Notes were listed by `updated_at`, which is right for something you are
-- actively editing and wrong for a recording. Porting 52 meetings stamped every
-- one of them within the same second, so a semester of lectures came back in an
-- arbitrary order — the correct order was sitting unused in `occurred_at`, which
-- carries the recording's start time.
--
-- Ordering on `occurred_at` alone is not the fix: the nine notes that were typed
-- rather than recorded have none, and would sink below every lecture no matter
-- how recently they were written. So the sort key is the note's own date when it
-- has one and its last edit otherwise, as a generated column — PostgREST can
-- order on a column but not on an expression, and doing it in the client would
-- only sort whichever page happened to be loaded.
--
-- STORED and recomputed on write, so an edited note still moves.

ALTER TABLE public.notes
  ADD COLUMN IF NOT EXISTS sort_at TIMESTAMPTZ
    GENERATED ALWAYS AS (COALESCE(occurred_at, updated_at)) STORED;

CREATE INDEX IF NOT EXISTS idx_notes_user_sort_at
  ON public.notes (user_id, is_pinned DESC, sort_at DESC)
  WHERE deleted_at IS NULL;
