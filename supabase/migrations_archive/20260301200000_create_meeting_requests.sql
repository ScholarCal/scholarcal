-- Meeting requests table for the meeting gatekeeper
CREATE TABLE IF NOT EXISTS meeting_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft')),
  external_event_id TEXT,
  organizer_email TEXT NOT NULL,
  organizer_name TEXT,
  title TEXT NOT NULL,
  proposed_start TIMESTAMPTZ NOT NULL,
  proposed_end TIMESTAMPTZ NOT NULL,
  priority_score REAL,
  auto_action TEXT CHECK (auto_action IN ('accept', 'decline', 'tentative', 'needs_review')),
  action_reasoning TEXT,
  user_decision TEXT CHECK (user_decision IN ('accepted', 'declined', 'tentative', 'counter_proposed')),
  alternative_times JSONB,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'auto_actioned', 'user_actioned', 'expired')),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_meeting_requests_user_status
  ON meeting_requests (user_id, status)
  WHERE status = 'pending';

ALTER TABLE meeting_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY meeting_requests_select ON meeting_requests
  FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY meeting_requests_insert ON meeting_requests
  FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY meeting_requests_update ON meeting_requests
  FOR UPDATE USING (auth.uid() = user_id);
