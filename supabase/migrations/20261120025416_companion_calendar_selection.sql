-- CMP-014: calendars the user unticked for the desktop companion (its
-- reminders and agenda). NULL (the default) shows every calendar; storing the
-- hidden set keeps newly connected calendars visible. Entries are
-- 'scholarcal', 'shared:<shared_calendars.id>' or
-- 'external:<provider>:<external_calendars.external_id>'.
-- Additive: older app code ignores the column.
alter table public.user_settings
  add column if not exists companion_hidden_calendar_ids text[] default null;

comment on column public.user_settings.companion_hidden_calendar_ids is
  'Desktop companion: unticked calendars (CMP-014); NULL = show all.';
