/*
  # Create external_calendars table
*/

CREATE TABLE IF NOT EXISTS external_calendars (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES calendar_integrations(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  context_code TEXT,
  name TEXT NOT NULL,
  color TEXT,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  is_read_only BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (connection_id, external_id)
);

CREATE INDEX IF NOT EXISTS external_calendars_user_idx
  ON external_calendars (user_id);

CREATE INDEX IF NOT EXISTS external_calendars_connection_idx
  ON external_calendars (connection_id);

ALTER TABLE external_calendars ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users access own external calendars" ON external_calendars;
CREATE POLICY "Users access own external calendars"
  ON external_calendars
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
