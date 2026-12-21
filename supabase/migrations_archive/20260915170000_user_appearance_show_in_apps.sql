/*
  # Account background: carry-over switch

  The extension always shows the account background. This switch decides
  whether the website, desktop app, and mobile app use it too. Defaults on, so
  a background chosen in the extension carries over unless turned off.
*/

ALTER TABLE public.user_appearance
  ADD COLUMN IF NOT EXISTS show_in_apps BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.user_appearance.show_in_apps IS
  'Whether the website, desktop, and mobile apps paint the account background. The extension ignores it.';
