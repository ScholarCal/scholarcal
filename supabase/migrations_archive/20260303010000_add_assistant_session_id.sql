-- Group assistant messages into chat threads/sessions.
ALTER TABLE IF EXISTS assistant_messages
  ADD COLUMN IF NOT EXISTS session_id TEXT NOT NULL DEFAULT 'legacy';

CREATE INDEX IF NOT EXISTS idx_assistant_messages_user_session_created
  ON assistant_messages (user_id, session_id, created_at ASC);
