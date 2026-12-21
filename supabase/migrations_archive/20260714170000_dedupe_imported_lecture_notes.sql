-- User-mediated lecture note imports are represented as meeting sessions so
-- they immediately appear beside ScholarCal recordings and transcripts.
-- The fingerprint lives in metadata to avoid coupling the meetings contract
-- to a specific third-party notes provider.

CREATE UNIQUE INDEX IF NOT EXISTS idx_meeting_sessions_user_import_fingerprint
  ON meeting_sessions (user_id, (metadata ->> 'import_fingerprint'))
  WHERE metadata ? 'import_fingerprint' AND deleted_at IS NULL;
