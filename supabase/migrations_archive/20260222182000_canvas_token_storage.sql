/*
  # Canvas token storage in calendar_integrations

  Adds per-user, server-side Canvas credential storage.
  Removes the security debt of passing credentials via query string.

  Changes:
    1. Add user_id UUID column (identity for new rows; existing rows keep user_email)
    2. Add Canvas-specific columns: canvas_domain, canvas_access_token, canvas_token_added_at
    3. Add unique constraint on (user_id, provider) — required for upsert conflict target
    4. Add RLS policy scoped to auth.uid() = user_id (existing email policy remains)

  All operations use IF NOT EXISTS / DO $$ guards — safe to re-run.
*/

-- 1. Add user_id column if not already present
ALTER TABLE calendar_integrations
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- 2. Add Canvas-specific columns
ALTER TABLE calendar_integrations
  ADD COLUMN IF NOT EXISTS canvas_domain TEXT,
  ADD COLUMN IF NOT EXISTS canvas_access_token TEXT,
  ADD COLUMN IF NOT EXISTS canvas_token_added_at TIMESTAMPTZ;

-- 3. Unique constraint on (user_id, provider) — enables upsert conflict resolution
--    Partial: only where user_id IS NOT NULL (legacy rows with only user_email are excluded)
CREATE UNIQUE INDEX IF NOT EXISTS calendar_integrations_user_id_provider_idx
  ON calendar_integrations (user_id, provider)
  WHERE user_id IS NOT NULL;

-- 4. Ensure RLS is enabled (idempotent)
ALTER TABLE calendar_integrations ENABLE ROW LEVEL SECURITY;

-- 5. Add user_id-based policy if not already present
--    Existing email-based policy remains for backward compat with Google/Apple rows
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'calendar_integrations'
      AND policyname = 'Users can only access own integrations'
  ) THEN
    CREATE POLICY "Users can only access own integrations"
      ON calendar_integrations
      FOR ALL
      USING (auth.uid() = user_id);
  END IF;
END $$;
