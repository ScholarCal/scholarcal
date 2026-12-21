-- Tracks whether someone has finished the iOS app's first-run intro.
--
-- Kept apart from welcome_guide_version, which tracks the web walkthrough. The
-- two cover different ground, and only the mobile one asks for notification
-- permission — sharing a single flag would mean a web user who installs the app
-- is never asked, and push is exactly what has never worked for anybody.
--
-- Defaults to 0 so every existing account is treated as not having seen it.
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS mobile_onboarding_version integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.user_settings.mobile_onboarding_version IS
  'Highest mobile first-run intro version completed. See lib/onboarding/mobileIntro.ts.';
