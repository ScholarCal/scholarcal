-- Contacts table for the contact intelligence system
CREATE TABLE IF NOT EXISTS contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  role TEXT,              -- 'professor', 'client', 'colleague', etc.
  organization TEXT,
  notes TEXT,
  context JSONB DEFAULT '{}',
  meeting_count INT DEFAULT 0,
  email_count INT DEFAULT 0,
  last_contacted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE(user_id, email)
);

-- RLS
ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage their own contacts"
  ON contacts FOR ALL
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- Index for name search
CREATE INDEX IF NOT EXISTS idx_contacts_user_name
  ON contacts (user_id, lower(name));
