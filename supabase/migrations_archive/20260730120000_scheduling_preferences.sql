-- Scheduling preferences.
--
-- Until now user_settings carried no scheduling preferences at all, so the
-- assistant packed events back-to-back (9-10 then 10-11) with no way for a
-- user to say otherwise. Booking pages already gave *external* bookers
-- buffer_before_minutes/buffer_after_minutes; the owner of the calendar had no
-- equivalent.
--
-- buffer_minutes is a soft preference: the free-window search pads busy spans
-- by it so proposed times are not adjacent to existing events. It is not a hard
-- constraint — an explicitly requested time is still honoured.

ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS buffer_minutes  integer NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS day_start_hour  integer NOT NULL DEFAULT 9,
  ADD COLUMN IF NOT EXISTS day_end_hour    integer NOT NULL DEFAULT 21,
  ADD COLUMN IF NOT EXISTS max_daily_scheduled_hours integer NOT NULL DEFAULT 8;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass
      AND conname = 'user_settings_buffer_minutes_range'
  ) THEN
    ALTER TABLE user_settings
      ADD CONSTRAINT user_settings_buffer_minutes_range
      CHECK (buffer_minutes >= 0 AND buffer_minutes <= 120);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass
      AND conname = 'user_settings_day_hours_valid'
  ) THEN
    -- A zero-length or inverted day would make the free-window search return
    -- nothing and the assistant would silently stop proposing times.
    ALTER TABLE user_settings
      ADD CONSTRAINT user_settings_day_hours_valid
      CHECK (
        day_start_hour >= 0 AND day_start_hour <= 23
        AND day_end_hour >= 1 AND day_end_hour <= 24
        AND day_end_hour > day_start_hour
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass
      AND conname = 'user_settings_max_daily_scheduled_hours_range'
  ) THEN
    ALTER TABLE user_settings
      ADD CONSTRAINT user_settings_max_daily_scheduled_hours_range
      CHECK (max_daily_scheduled_hours >= 1 AND max_daily_scheduled_hours <= 24);
  END IF;
END
$$;
