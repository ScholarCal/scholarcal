-- Shared calendars and membership
CREATE TABLE IF NOT EXISTS shared_calendars (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id UUID NOT NULL,
  color TEXT DEFAULT '#6366f1',
  description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shared_calendar_members (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  calendar_id UUID NOT NULL REFERENCES shared_calendars(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  role TEXT NOT NULL DEFAULT 'viewer' CHECK (role IN ('owner', 'editor', 'viewer')),
  invited_email TEXT,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS shared_calendar_members_unique
  ON shared_calendar_members(calendar_id, user_id);

-- Add shared_calendar_id to user_events (nullable — null = personal)
ALTER TABLE user_events ADD COLUMN IF NOT EXISTS shared_calendar_id UUID REFERENCES shared_calendars(id);

-- RLS
ALTER TABLE shared_calendars ENABLE ROW LEVEL SECURITY;
ALTER TABLE shared_calendar_members ENABLE ROW LEVEL SECURITY;

-- Owner can do anything on their calendars
CREATE POLICY shared_calendars_owner ON shared_calendars
  USING (owner_id = auth.uid());

-- Members can read calendars they belong to
CREATE POLICY shared_calendars_member_read ON shared_calendars
  FOR SELECT USING (
    id IN (SELECT calendar_id FROM shared_calendar_members WHERE user_id = auth.uid())
  );

-- Members can read/write their own membership rows
CREATE POLICY shared_calendar_members_self ON shared_calendar_members
  USING (user_id = auth.uid());

-- Calendar owners can manage all members
CREATE POLICY shared_calendar_members_owner ON shared_calendar_members
  USING (
    calendar_id IN (SELECT id FROM shared_calendars WHERE owner_id = auth.uid())
  );
