-- Migration: create user_settings table
-- Each user has exactly one row (UNIQUE on user_id).
-- Settings are flat columns for easy querying. The row is
-- upserted with defaults on first GET /api/settings.

CREATE TABLE IF NOT EXISTS user_settings (
  id                             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                        UUID        NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Calendar / display
  timezone                       TEXT        NOT NULL DEFAULT 'UTC',
  week_start                     TEXT        NOT NULL DEFAULT 'sunday'
                                   CHECK (week_start IN ('sunday', 'monday')),
  time_format                    TEXT        NOT NULL DEFAULT '12'
                                   CHECK (time_format IN ('12', '24')),
  show_week_numbers              BOOLEAN     NOT NULL DEFAULT false,

  -- Event creation defaults
  default_event_duration_minutes INTEGER     NOT NULL DEFAULT 60
                                   CHECK (default_event_duration_minutes BETWEEN 5 AND 1440),
  default_event_color            TEXT,

  -- Reminder defaults (array of minute offsets, e.g. ARRAY[10, 30])
  default_reminder_minutes       INTEGER[]   NOT NULL DEFAULT '{}',

  -- Notification channels
  notify_in_app                  BOOLEAN     NOT NULL DEFAULT true,
  notify_email                   BOOLEAN     NOT NULL DEFAULT false,
  notify_sms                     BOOLEAN     NOT NULL DEFAULT false,
  notify_push                    BOOLEAN     NOT NULL DEFAULT false,

  -- Quiet hours (no reminders sent during this window)
  quiet_hours_enabled            BOOLEAN     NOT NULL DEFAULT false,
  quiet_hours_start              TIME        NOT NULL DEFAULT '22:00:00',
  quiet_hours_end                TIME        NOT NULL DEFAULT '08:00:00',

  -- Provider sync
  auto_sync_enabled              BOOLEAN     NOT NULL DEFAULT true,

  created_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index for single-row lookup (already covered by UNIQUE but explicit for clarity)
CREATE INDEX IF NOT EXISTS idx_user_settings_user_id ON user_settings (user_id);

-- Row-level security — users can only read/write their own row
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_own_settings"
  ON user_settings
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Auto-update updated_at on write
CREATE OR REPLACE FUNCTION update_user_settings_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_user_settings_updated_at
  BEFORE UPDATE ON user_settings
  FOR EACH ROW
  EXECUTE FUNCTION update_user_settings_updated_at();
