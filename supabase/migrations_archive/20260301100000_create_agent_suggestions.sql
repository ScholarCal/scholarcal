-- Agent suggestions table for proactive AI recommendations
CREATE TABLE IF NOT EXISTS agent_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN (
    'back_to_back', 'blocked_hours_violation', 'fragmented_time',
    'conflict', 'overbooked_day', 'reschedule_opportunity',
    'briefing', 'email_reply_draft'
  )),
  title TEXT NOT NULL,
  description TEXT,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  suggested_action JSONB,
  context JSONB,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed', 'expired')),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_suggestions_user_status
  ON agent_suggestions (user_id, status)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_agent_suggestions_user_type
  ON agent_suggestions (user_id, type);

ALTER TABLE agent_suggestions ENABLE ROW LEVEL SECURITY;

CREATE POLICY agent_suggestions_select ON agent_suggestions
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY agent_suggestions_insert ON agent_suggestions
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY agent_suggestions_update ON agent_suggestions
  FOR UPDATE USING (auth.uid() = user_id);
CREATE POLICY agent_suggestions_delete ON agent_suggestions
  FOR DELETE USING (auth.uid() = user_id);
