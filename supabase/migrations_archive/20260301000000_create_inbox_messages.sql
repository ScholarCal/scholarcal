-- Inbox messages table for synced email messages
CREATE TABLE IF NOT EXISTS inbox_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft')),
  message_id TEXT NOT NULL,
  thread_id TEXT,
  from_email TEXT NOT NULL,
  from_name TEXT,
  to_emails TEXT[] DEFAULT '{}',
  cc_emails TEXT[] DEFAULT '{}',
  subject TEXT,
  snippet TEXT,
  body_preview TEXT,
  received_at TIMESTAMPTZ NOT NULL,
  is_read BOOLEAN DEFAULT false,
  is_starred BOOLEAN DEFAULT false,
  labels TEXT[] DEFAULT '{}',
  has_attachments BOOLEAN DEFAULT false,
  importance TEXT DEFAULT 'normal' CHECK (importance IN ('low', 'normal', 'high')),
  priority_score REAL,
  category TEXT CHECK (category IN ('scheduling', 'action_required', 'informational', 'marketing', 'social', 'updates', 'forums', 'other')),
  ai_summary TEXT,
  triaged_at TIMESTAMPTZ,
  content_hash TEXT,
  last_seen_at TIMESTAMPTZ DEFAULT now(),
  is_stale BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (user_id, provider, message_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_inbox_messages_user_received
  ON inbox_messages (user_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbox_messages_unread
  ON inbox_messages (user_id, is_read)
  WHERE is_read = false;

CREATE INDEX IF NOT EXISTS idx_inbox_messages_untriaged
  ON inbox_messages (user_id, triaged_at)
  WHERE triaged_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_inbox_messages_category
  ON inbox_messages (user_id, category);

-- RLS
ALTER TABLE inbox_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY inbox_messages_select ON inbox_messages
  FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY inbox_messages_insert ON inbox_messages
  FOR INSERT WITH CHECK (auth.uid() = user_id);

CREATE POLICY inbox_messages_update ON inbox_messages
  FOR UPDATE USING (auth.uid() = user_id);

CREATE POLICY inbox_messages_delete ON inbox_messages
  FOR DELETE USING (auth.uid() = user_id);
