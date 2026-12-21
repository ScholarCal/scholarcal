/*
  # Add conferencing fields to user_events
*/

ALTER TABLE user_events
  ADD COLUMN IF NOT EXISTS conference_type TEXT
    CONSTRAINT user_events_conference_type_check
    CHECK (conference_type IN ('meet', 'zoom', 'teams', 'none'))
    DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS conference_link TEXT,
  ADD COLUMN IF NOT EXISTS conference_id TEXT,
  ADD COLUMN IF NOT EXISTS conference_host_link TEXT,
  ADD COLUMN IF NOT EXISTS conference_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS user_events_conference_idx
  ON user_events (user_id, conference_type)
  WHERE conference_type != 'none';
