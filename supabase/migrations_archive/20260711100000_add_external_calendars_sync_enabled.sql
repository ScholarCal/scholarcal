-- Per-calendar sync opt-out (e.g. exclude a provider's holiday calendar).
-- Default true = zero behavior change until a user toggles a calendar off.

ALTER TABLE public.external_calendars
  ADD COLUMN IF NOT EXISTS sync_enabled BOOLEAN NOT NULL DEFAULT true;
