/*
  # Per-course colour overrides, and freeing imported events to be recoloured

  Two related changes.

  ## 1. course_color_preferences

  A user can pin a specific colour to a course. This is a preferences table
  rather than a column on the events, because the events it has to cover do not
  all exist as rows: Canvas, Google, and Microsoft course events are derived at
  read time and `external_events` has no colour column at all. Keying on the
  course rather than the event also means recolouring a class is one write
  instead of one per meeting for the whole term.

  `course_key` is whatever the unified events route uses to group a course
  (`context_code`, `course_<id>`, or the external calendar id) — deliberately
  text and not a foreign key, since the courses themselves live in three
  different providers and in `study_courses`, none of which is authoritative.

  ## 2. Clearing auto-assigned schedule-upload colours

  The schedule importer used to stamp every row with a colour hashed from its
  title, so a stored colour did not mean "somebody chose this". The read layer
  now derives colour from the owner and the course, and treats a stored value as
  a deliberate override — which only works if the machine-assigned values are
  cleared first. These were never picked by a human, so nothing is lost.
*/

CREATE TABLE IF NOT EXISTS public.course_color_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_key TEXT NOT NULL CHECK (length(trim(course_key)) > 0),
  -- Six digits only. The web views build translucency by concatenating an alpha
  -- suffix onto this value, which yields a valid colour only in that form.
  color TEXT NOT NULL CHECK (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, course_key)
);

ALTER TABLE public.course_color_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "own_course_colors" ON public.course_color_preferences;
CREATE POLICY "own_course_colors" ON public.course_color_preferences
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS idx_course_color_preferences_user
  ON public.course_color_preferences (user_id);

-- Clear the importer's machine-assigned colours so the derived scheme applies.
-- Scoped to schedule uploads: colours on hand-created events may well have been
-- chosen deliberately and must not be touched.
UPDATE public.user_events
   SET color = NULL
 WHERE source = 'schedule_upload_ai'
   AND color IS NOT NULL;
