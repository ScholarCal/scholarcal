-- RAG / Vector Memory for AI Agent
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE user_memory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  embedding vector(1536),
  category TEXT NOT NULL CHECK (category IN ('preference', 'study_pattern', 'schedule_habit', 'conversation_insight', 'contact_context')),
  metadata JSONB DEFAULT '{}',
  source TEXT DEFAULT 'assistant',
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE user_memory ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own_memory" ON user_memory FOR ALL USING (auth.uid() = user_id);

-- ivfflat index for cosine similarity search
-- Note: requires at least 100 rows before the index becomes effective
CREATE INDEX idx_user_memory_embedding ON user_memory USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
CREATE INDEX idx_user_memory_user_cat ON user_memory(user_id, category, created_at DESC);
