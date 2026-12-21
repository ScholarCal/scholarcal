-- Behavioural check of 20261120120000_weekly_transcription_caps_stopgap.sql
-- (PRC-010) on a restored baseline, applied after the catalog migration it
-- follows. Re-applying is a no-op.
\ir ../migrations/20261119120000_weekly_quotas_match_plan_catalog.sql
\ir ../migrations/20261120120000_weekly_transcription_caps_stopgap.sql
\ir ../migrations/20261120120000_weekly_transcription_caps_stopgap.sql

DO $$
DECLARE
  v_rows text;
BEGIN
  SELECT string_agg(format('%s/%s=%s', billing_tier, feature, coalesce(weekly_quota::text, 'unlimited')), ',' ORDER BY billing_tier, feature)
  INTO v_rows
  FROM public.feature_policy
  WHERE feature IN ('meetings_recorded', 'meetings_transcription', 'ai_scheduling');
  ASSERT v_rows = 'free/meetings_transcription=60,free/meetings_recorded=3,free/ai_scheduling=10,'
    || 'pro/meetings_transcription=75,pro/meetings_recorded=8,pro/ai_scheduling=60,'
    || 'max/meetings_transcription=170,max/meetings_recorded=20,max/ai_scheduling=250,'
    || 'team_pro/meetings_transcription=75,team_pro/meetings_recorded=8,team_pro/ai_scheduling=60,'
    || 'team_max/meetings_transcription=170,team_max/meetings_recorded=20,team_max/ai_scheduling=250,'
    || 'dev/meetings_transcription=unlimited,dev/meetings_recorded=unlimited,dev/ai_scheduling=unlimited',
    format('stopgap caps must match PLAN_CATALOG, got %s', v_rows);
  ASSERT (SELECT bool_and(enabled) FROM public.feature_policy WHERE feature = 'meetings_transcription' AND billing_tier <> 'dev'), 'transcription rows must stay enabled';
  ASSERT (SELECT count(*) = 32 FROM public.feature_policy), 'no rows added or removed';
END $$;

-- A Free user is capped at 60 minutes.
BEGIN;
INSERT INTO auth.users(id, email) VALUES ('c2222222-2222-4222-8222-222222222222', 'quota-stopgap@example.invalid')
ON CONFLICT DO NOTHING;
DO $$
DECLARE
  v_user uuid := 'c2222222-2222-4222-8222-222222222222';
  v_decision jsonb;
BEGIN
  v_decision := public.reserve_weekly_feature_usage_for_user(v_user, 'meetings_transcription', 60, 'stopgap-test:minutes:1', '{}'::jsonb);
  ASSERT (v_decision ->> 'allowed')::boolean, format('60 minutes must be allowed: %s', v_decision);
  v_decision := public.reserve_weekly_feature_usage_for_user(v_user, 'meetings_transcription', 1, 'stopgap-test:minutes:2', '{}'::jsonb);
  ASSERT NOT (v_decision ->> 'allowed')::boolean AND (v_decision ->> 'limit')::int = 60, format('minute 61 must be denied: %s', v_decision);
END $$;
ROLLBACK;
