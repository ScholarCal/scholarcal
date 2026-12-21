/*
  Add provider column to sync_runs.
  Needed for unified /api/unified/sync dispatcher and status polling.
  Default 'canvas' covers all existing rows.
*/

ALTER TABLE sync_runs
  ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'canvas'
    CHECK (provider IN ('canvas', 'google'));

-- Index for fast per-provider status queries
CREATE INDEX IF NOT EXISTS sync_runs_provider_user_idx
  ON sync_runs (provider, user_id, started_at DESC);
