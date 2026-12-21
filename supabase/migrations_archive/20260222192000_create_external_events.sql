/*
  # Create external_events table
*/

CREATE TABLE IF NOT EXISTS external_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_calendar_id TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'event'
    CHECK (source_type IN ('event', 'assignment')),
  title TEXT NOT NULL,
  description TEXT,
  location TEXT,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  all_day BOOLEAN NOT NULL DEFAULT false,
  timezone TEXT,
  status TEXT,
  source_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  content_hash TEXT,
  last_seen_at TIMESTAMPTZ,
  is_stale BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, external_calendar_id, external_event_id)
);

CREATE INDEX IF NOT EXISTS external_events_user_idx
  ON external_events (user_id);

CREATE INDEX IF NOT EXISTS external_events_window_idx
  ON external_events (user_id, start_time, end_time)
  WHERE is_stale = false;

CREATE INDEX IF NOT EXISTS external_events_hash_idx
  ON external_events (content_hash)
  WHERE content_hash IS NOT NULL;

ALTER TABLE external_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users access own external events" ON external_events;
CREATE POLICY "Users access own external events"
  ON external_events
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
