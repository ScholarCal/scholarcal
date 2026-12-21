-- Public holidays settings for unified calendar feed
ALTER TABLE IF EXISTS user_settings
  ADD COLUMN IF NOT EXISTS show_public_holidays BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS public_holiday_calendar_id TEXT NOT NULL DEFAULT 'en.usa#holiday@group.v.calendar.google.com';
