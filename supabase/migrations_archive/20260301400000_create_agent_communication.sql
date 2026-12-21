-- Agent-to-Agent Communication Protocol tables

-- Agent profiles: one per user, stores AI secretary preferences
CREATE TABLE IF NOT EXISTS agent_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL DEFAULT 'AI Secretary',
  preferences JSONB DEFAULT '{}',
  auto_accept_threshold REAL DEFAULT 0.8,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE agent_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY agent_profiles_own ON agent_profiles
  FOR ALL USING (auth.uid() = user_id);

-- Allow reading any profile (needed for negotiation)
CREATE POLICY agent_profiles_read ON agent_profiles
  FOR SELECT USING (true);

-- Agent messages: the message bus for agent-to-agent communication
CREATE TABLE IF NOT EXISTS agent_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL,
  from_agent_id UUID NOT NULL REFERENCES agent_profiles(id),
  to_agent_id UUID NOT NULL REFERENCES agent_profiles(id),
  message_type TEXT NOT NULL CHECK (message_type IN (
    'meeting_proposal', 'availability_query', 'availability_response',
    'counter_proposal', 'accept', 'decline', 'cancel'
  )),
  payload JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'expired', 'failed')),
  requires_user_confirmation BOOLEAN DEFAULT false,
  user_confirmed BOOLEAN,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_messages_to_status
  ON agent_messages (to_agent_id, status)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_agent_messages_conversation
  ON agent_messages (conversation_id, created_at);

ALTER TABLE agent_messages ENABLE ROW LEVEL SECURITY;

-- Read messages sent to or from own agent
CREATE POLICY agent_messages_read ON agent_messages
  FOR SELECT USING (
    from_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
    OR to_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
  );

-- Insert only from own agent
CREATE POLICY agent_messages_insert ON agent_messages
  FOR INSERT WITH CHECK (
    from_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
  );

-- Update own messages
CREATE POLICY agent_messages_update ON agent_messages
  FOR UPDATE USING (
    to_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
  );

-- Agent negotiations: tracks the overall state of a negotiation
CREATE TABLE IF NOT EXISTS agent_negotiations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL UNIQUE,
  initiator_agent_id UUID NOT NULL REFERENCES agent_profiles(id),
  responder_agent_id UUID NOT NULL REFERENCES agent_profiles(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN (
    'open', 'agreed', 'declined', 'expired', 'cancelled'
  )),
  subject TEXT NOT NULL,
  agreed_time_start TIMESTAMPTZ,
  agreed_time_end TIMESTAMPTZ,
  resulting_event_ids JSONB DEFAULT '[]',
  round_count INTEGER DEFAULT 0,
  max_rounds INTEGER DEFAULT 3,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_agent_negotiations_agents
  ON agent_negotiations (initiator_agent_id, responder_agent_id, status);

ALTER TABLE agent_negotiations ENABLE ROW LEVEL SECURITY;

CREATE POLICY agent_negotiations_read ON agent_negotiations
  FOR SELECT USING (
    initiator_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
    OR responder_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
  );

CREATE POLICY agent_negotiations_insert ON agent_negotiations
  FOR INSERT WITH CHECK (
    initiator_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
  );

CREATE POLICY agent_negotiations_update ON agent_negotiations
  FOR UPDATE USING (
    initiator_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
    OR responder_agent_id IN (SELECT id FROM agent_profiles WHERE user_id = auth.uid())
  );
