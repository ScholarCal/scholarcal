/*
  # First-run walkthrough progress

  The intro sends people away mid-flow: connecting Google or Microsoft is a
  full-page OAuth redirect. Where they were has to survive that, so it is stored
  on the settings row rather than in component state.

  Shape: { current_step_id: text | null, completed: text[], skipped: text[] }.
  Parsed defensively by lib/onboarding/walkthrough/WalkthroughProgress.ts, and
  anything unreadable restarts the intro, so no CHECK constraint is needed.

  Whether the intro is due at all is still `welcome_guide_version`. This column
  is only the bookmark.
*/

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS walkthrough_progress JSONB;

COMMENT ON COLUMN public.user_settings.walkthrough_progress IS
  'Bookmark inside the first-run walkthrough: {current_step_id, completed[], skipped[]}. NULL = not started.';
