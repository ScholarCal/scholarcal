-- Migration: create assistant_messages table for persistent chat history
--
-- Each row is one message turn (user or assistant).
-- RLS: users can only read/write their own rows.

CREATE TABLE IF NOT EXISTS assistant_messages (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content     TEXT NOT NULL,
  metadata    JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Index for fast per-user chronological queries
CREATE INDEX IF NOT EXISTS idx_assistant_messages_user_created
  ON assistant_messages (user_id, created_at ASC);

-- RLS
ALTER TABLE assistant_messages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "users_own_messages"
  ON assistant_messages
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);
