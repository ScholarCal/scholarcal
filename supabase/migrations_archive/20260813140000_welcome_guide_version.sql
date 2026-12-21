/*
  # Welcome guide, versioned

  `onboarding_completed_at` answers "has this person ever been onboarded", which
  is the wrong question once the guide itself changes: every existing user has a
  timestamp, so a rewritten guide would never be shown to any of them — only to
  people who sign up afterwards.

  A version number answers the right question — "has this person seen *this*
  guide" — so a materially new guide can be shown once to everybody, and only
  once each. Existing rows default to 0, which is below the current version, so
  they are all due.

  Kept separate from `onboarding_completed_at` and `tour_completed_at` rather
  than replacing them: those still record when someone first finished the survey
  and the tour, and other code reads them.
*/

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS welcome_guide_version INTEGER NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.user_settings.welcome_guide_version IS
  'Highest welcome-guide version this user has completed. Below CURRENT_WELCOME_GUIDE_VERSION (lib/onboarding/welcomeGuide.ts) means the guide is due.';
