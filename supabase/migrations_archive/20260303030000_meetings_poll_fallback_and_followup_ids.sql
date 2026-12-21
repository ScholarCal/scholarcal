-- Meetings gap closure:
-- 1) polling fallback support table for provider bridge state
-- 2) dedicated follow-up persistence columns on meeting_summaries

CREATE TABLE IF NOT EXISTS meeting_provider_bridge_status (
  id BIGINT PRIMARY KEY GENERATED ALWAYS AS IDENTITY,
  external_session_id TEXT NOT NULL,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event TEXT NOT NULL CHECK (event IN ('transcript.ready', 'summary.ready', 'recommendations.ready', 'meeting.failed')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (external_session_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_meeting_provider_bridge_status_user_created
  ON meeting_provider_bridge_status (user_id, created_at DESC);

ALTER TABLE meeting_provider_bridge_status ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'meeting_provider_bridge_status'
      AND policyname = 'users_own_meeting_provider_bridge_status'
  ) THEN
    CREATE POLICY "users_own_meeting_provider_bridge_status"
      ON meeting_provider_bridge_status FOR ALL
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END
$$;

ALTER TABLE meeting_summaries
  ADD COLUMN IF NOT EXISTS follow_up_message_id TEXT,
  ADD COLUMN IF NOT EXISTS follow_up_thread_id TEXT;

CREATE OR REPLACE FUNCTION update_meeting_provider_bridge_status_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_meeting_provider_bridge_status_updated_at ON meeting_provider_bridge_status;
CREATE TRIGGER trg_meeting_provider_bridge_status_updated_at
  BEFORE UPDATE ON meeting_provider_bridge_status
  FOR EACH ROW
  EXECUTE FUNCTION update_meeting_provider_bridge_status_updated_at();
