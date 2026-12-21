/*
  Add 'microsoft' to provider CHECK constraints on all integration tables.
  Safe to re-run: drops and re-creates constraints.
*/

-- calendar_integrations
ALTER TABLE calendar_integrations
  DROP CONSTRAINT IF EXISTS calendar_integrations_provider_check;

ALTER TABLE calendar_integrations
  ADD CONSTRAINT calendar_integrations_provider_check
  CHECK (provider IN ('canvas', 'google', 'microsoft', 'apple'));

-- external_calendars
-- NOTE: external_calendars does not have a provider column; provider is derived
-- via connection_id -> calendar_integrations.provider, so no provider CHECK here.

-- external_events
ALTER TABLE external_events
  DROP CONSTRAINT IF EXISTS external_events_provider_check;

ALTER TABLE external_events
  ADD CONSTRAINT external_events_provider_check
  CHECK (provider IN ('canvas', 'google', 'microsoft', 'apple'));
