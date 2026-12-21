-- Add 'calendly' as a connectable provider.
--
-- Calendly is availability-only: ScholarCal reads busy times so it never
-- proposes a slot the user has already sold through Calendly. It is
-- deliberately NOT added to external_events_provider_check, because we never
-- mirror Calendly bookings into the events table — Calendly's API has no way to
-- write back, so a mirrored copy could not be kept in sync and would drift into
-- phantom events if a booking were cancelled on their side. Busy times are read
-- live at availability-check time instead.
--
-- Additive and idempotent per the repo's migration rules.

ALTER TABLE public.calendar_integrations
  DROP CONSTRAINT IF EXISTS calendar_integrations_provider_check;

ALTER TABLE public.calendar_integrations
  ADD CONSTRAINT calendar_integrations_provider_check
  CHECK (provider IN ('canvas', 'google', 'microsoft', 'apple', 'zoom', 'caldav', 'calendly'));
