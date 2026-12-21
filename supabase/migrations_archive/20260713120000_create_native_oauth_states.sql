-- One-time OAuth handoffs for bundled iOS/Android clients. The raw state is
-- never persisted; callbacks atomically consume the SHA-256 hash.
CREATE TABLE IF NOT EXISTS native_oauth_states (
  state_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'microsoft')),
  requested_scopes TEXT[] NOT NULL DEFAULT '{}',
  return_url TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_native_oauth_states_expiry
  ON native_oauth_states (expires_at)
  WHERE consumed_at IS NULL;

ALTER TABLE native_oauth_states ENABLE ROW LEVEL SECURITY;

-- No user policy is intentional: only server-side service-role code may
-- create or consume handoff state.
