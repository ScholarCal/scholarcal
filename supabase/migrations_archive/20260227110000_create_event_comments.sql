CREATE TABLE IF NOT EXISTS event_comments (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  event_id UUID NOT NULL REFERENCES user_events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS event_comments_event_id_idx ON event_comments(event_id);

ALTER TABLE event_comments ENABLE ROW LEVEL SECURITY;

CREATE POLICY event_comments_user ON event_comments
  USING (user_id = auth.uid());
