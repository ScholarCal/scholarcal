/*
  # Calendar scroll direction

  vertical: months stack in one continuous feed (the original layout).
  horizontal: month, week, and day sit side by side and are swiped sideways.
*/

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS calendar_scroll_direction TEXT NOT NULL DEFAULT 'vertical';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_settings'::regclass AND conname = 'user_settings_calendar_scroll_direction_check'
  ) THEN
    ALTER TABLE public.user_settings
      ADD CONSTRAINT user_settings_calendar_scroll_direction_check
      CHECK (calendar_scroll_direction IN ('vertical', 'horizontal'));
  END IF;
END $$;
