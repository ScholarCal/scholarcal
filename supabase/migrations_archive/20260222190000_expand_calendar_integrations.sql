/*
  # Expand calendar_integrations to Unified Calendar schema

  - Adds provider-agnostic fields for connections
  - Extends provider check constraint
  - Replaces RLS with auth.uid() = user_id
*/

-- Add new columns (idempotent)
ALTER TABLE calendar_integrations
  ADD COLUMN IF NOT EXISTS institution_base_url TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS scopes TEXT[],
  ADD COLUMN IF NOT EXISTS last_sync_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sync_cursor TEXT,
  ADD COLUMN IF NOT EXISTS access_token TEXT,
  ADD COLUMN IF NOT EXISTS refresh_token TEXT,
  ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;

-- Ensure provider constraint includes google + microsoft
ALTER TABLE calendar_integrations
  DROP CONSTRAINT IF EXISTS calendar_integrations_provider_check;

ALTER TABLE calendar_integrations
  ADD CONSTRAINT calendar_integrations_provider_check
  CHECK (provider IN ('canvas', 'google', 'microsoft', 'apple'));

-- Replace email-based RLS policy with user_id-based only
DROP POLICY IF EXISTS "Users can manage their own calendar integrations" ON calendar_integrations;
DROP POLICY IF EXISTS "Users can only access own integrations" ON calendar_integrations;

ALTER TABLE calendar_integrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users access own integrations" ON calendar_integrations;
CREATE POLICY "Users access own integrations"
  ON calendar_integrations
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Index to speed active connection lookups
CREATE INDEX IF NOT EXISTS calendar_integrations_status_idx
  ON calendar_integrations (user_id, status)
  WHERE status = 'active';
