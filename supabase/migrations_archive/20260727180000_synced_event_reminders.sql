-- Reminders for events synced in from linked calendars.
--
-- ScholarCal's value here is that you keep using Google/Outlook/Apple and it
-- reminds you underneath them. Until now events mirrored from those sources
-- landed with reminder_schedule NULL and were never queued, so they silently
-- never reminded anyone.
--
-- This needs an explicit toggle rather than reusing default_reminder_minutes:
-- that column defaults to '{}', which is indistinguishable from "the user
-- deliberately turned reminders off". Without a separate flag there is no way
-- to have reminders on by default AND still let someone switch them off.
--
-- Additive and idempotent per the repo's migration rules.

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS synced_event_reminders boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.user_settings.synced_event_reminders IS
  'When true, events imported from linked calendars (Google/Microsoft/CalDAV/iCal) get the user''s default reminder schedule applied on sync.';
