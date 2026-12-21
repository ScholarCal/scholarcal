-- Zoom OAuth connections reuse the provider-neutral integration store. Zoom
-- access and refresh tokens are additionally AES-GCM encrypted by the app.
ALTER TABLE public.calendar_integrations
  DROP CONSTRAINT IF EXISTS calendar_integrations_provider_check;

ALTER TABLE public.calendar_integrations
  ADD CONSTRAINT calendar_integrations_provider_check
  CHECK (provider IN ('canvas', 'google', 'microsoft', 'apple', 'zoom'));

CREATE INDEX IF NOT EXISTS calendar_integrations_zoom_user_idx
  ON public.calendar_integrations ((provider_metadata ->> 'zoomUserId'))
  WHERE provider = 'zoom';
