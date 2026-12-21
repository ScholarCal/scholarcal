/*
  # Add reminder_schedule and reminded_at columns to user_events

  reminder_schedule: JSONB array of offsets at which to fire reminders.
    Default: [{"offset_minutes": 1440}]  -- 24 hours before start
    Example with multiple offsets:
      [{"offset_minutes": 1440}, {"offset_minutes": 60}]

  reminded_at: JSONB map of offset_minutes (as string key) → ISO timestamp
    when the reminder was sent. Used as a dedup guard — an entry here means
    that reminder has already fired and must not fire again.
    Default: {}  (empty map = no reminders sent yet)
    Example after 24h reminder fires:
      {"1440": "2026-02-22T10:00:00Z"}

  Partial index on (status, start_time) for confirmed events only —
  the cron worker queries exactly this filter.
*/

ALTER TABLE user_events
  ADD COLUMN IF NOT EXISTS reminder_schedule JSONB
    NOT NULL DEFAULT '[{"offset_minutes": 1440}]'::jsonb,
  ADD COLUMN IF NOT EXISTS reminded_at JSONB
    NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_user_events_reminder
  ON user_events (status, start_time)
  WHERE status = 'confirmed';
