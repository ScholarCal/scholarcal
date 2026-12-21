/*
  Add 'caldav' to provider CHECK constraints so CalDAV connections and mirrored
  events can be persisted alongside the existing calendar providers.
*/

ALTER TABLE public.calendar_integrations
  DROP CONSTRAINT IF EXISTS calendar_integrations_provider_check;

ALTER TABLE public.calendar_integrations
  ADD CONSTRAINT calendar_integrations_provider_check
  CHECK (provider IN ('canvas', 'google', 'microsoft', 'apple', 'zoom', 'caldav'));

ALTER TABLE public.external_events
  DROP CONSTRAINT IF EXISTS external_events_provider_check;

ALTER TABLE public.external_events
  ADD CONSTRAINT external_events_provider_check
  CHECK (provider IN ('canvas', 'google', 'microsoft', 'apple', 'caldav'));

