DO $$ BEGIN
  CREATE TYPE feature_key AS ENUM (
    'meetings_transcription',
    'youtube_single',
    'youtube_playlist'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE queue_tier AS ENUM ('dev', 'max', 'pro', 'free', 'guest_paid', 'guest_free');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE actor_kind AS ENUM ('user', 'guest');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS feature_policy (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  billing_tier billing_tier NOT NULL,
  feature feature_key NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT false,
  lifetime_trial_count INTEGER NOT NULL DEFAULT 0,
  daily_quota INTEGER NOT NULL DEFAULT 0,
  monthly_quota INTEGER NOT NULL DEFAULT 0,
  max_active_jobs INTEGER NOT NULL DEFAULT 0,
  playlist_max_items INTEGER NOT NULL DEFAULT 0,
  max_media_minutes INTEGER NOT NULL DEFAULT 0,
  queue_tier queue_tier NOT NULL DEFAULT 'free',
  processing_sla_hours INTEGER NOT NULL DEFAULT 24,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (billing_tier, feature)
);

ALTER TABLE feature_policy ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS feature_policy_read_auth ON feature_policy;
CREATE POLICY feature_policy_read_auth ON feature_policy FOR SELECT TO authenticated USING (true);

CREATE TABLE IF NOT EXISTS feature_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type actor_kind NOT NULL,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  guest_id UUID,
  feature feature_key NOT NULL,
  units INTEGER NOT NULL DEFAULT 1 CHECK (units > 0),
  event_type TEXT NOT NULL CHECK (event_type IN ('trial_consumed','job_created','job_completed','job_failed','preview','paid_unlock')),
  ref_type TEXT,
  ref_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (actor_type = 'user' AND user_id IS NOT NULL AND guest_id IS NULL) OR
    (actor_type = 'guest' AND guest_id IS NOT NULL AND user_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_feature_usage_user_feature_created
  ON feature_usage_ledger (user_id, feature, created_at DESC)
  WHERE user_id IS NOT NULL;

ALTER TABLE feature_usage_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS feature_usage_user_read_own ON feature_usage_ledger;
CREATE POLICY feature_usage_user_read_own ON feature_usage_ledger FOR SELECT USING (auth.uid() = user_id);

ALTER TABLE youtube_summary_jobs
  ADD COLUMN IF NOT EXISTS queue_tier queue_tier NOT NULL DEFAULT 'free',
  ADD COLUMN IF NOT EXISTS available_after TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS gated_by_plan BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS paywall_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS estimated_ready_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS feature feature_key NOT NULL DEFAULT 'youtube_playlist';

CREATE INDEX IF NOT EXISTS idx_youtube_jobs_queue_pick
  ON youtube_summary_jobs (status, queue_tier, available_after, created_at);

ALTER TABLE meeting_sessions
  ADD COLUMN IF NOT EXISTS gated_by_plan BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS paywall_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS feature feature_key NOT NULL DEFAULT 'meetings_transcription';

INSERT INTO feature_policy
(billing_tier, feature, enabled, lifetime_trial_count, daily_quota, monthly_quota, max_active_jobs, playlist_max_items, max_media_minutes, queue_tier, processing_sla_hours)
VALUES
('free','meetings_transcription', false, 1, 0, 0, 0, 0, 30, 'free', 24),
('free','youtube_single',         false, 1, 0, 0, 0, 0, 30, 'free', 24),
('free','youtube_playlist',       false, 1, 0, 0, 0, 3, 60, 'free', 24),
('pro','meetings_transcription', true, 0, 5, 80, 1, 0, 240, 'pro', 12),
('pro','youtube_single',         true, 0, 5, 80, 1, 0, 240, 'pro', 12),
('pro','youtube_playlist',       true, 0, 2, 20, 1, 50, 480, 'pro', 12),
('max','meetings_transcription', true, 0, 20, 400, 3, 0, 1440, 'max', 1),
('max','youtube_single',         true, 0, 20, 400, 3, 0, 1440, 'max', 1),
('max','youtube_playlist',       true, 0, 8, 100, 3, 200, 2880, 'max', 1),
('dev','meetings_transcription', true, 9999, 9999, 99999, 99, 9999, 99999, 'dev', 0),
('dev','youtube_single',         true, 9999, 9999, 99999, 99, 9999, 99999, 'dev', 0),
('dev','youtube_playlist',       true, 9999, 9999, 99999, 99, 9999, 99999, 'dev', 0)
ON CONFLICT (billing_tier, feature) DO UPDATE SET
  enabled = EXCLUDED.enabled,
  lifetime_trial_count = EXCLUDED.lifetime_trial_count,
  daily_quota = EXCLUDED.daily_quota,
  monthly_quota = EXCLUDED.monthly_quota,
  max_active_jobs = EXCLUDED.max_active_jobs,
  playlist_max_items = EXCLUDED.playlist_max_items,
  max_media_minutes = EXCLUDED.max_media_minutes,
  queue_tier = EXCLUDED.queue_tier,
  processing_sla_hours = EXCLUDED.processing_sla_hours,
  updated_at = now();
