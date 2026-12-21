-- Behavioural check of 20261119120000_weekly_quotas_match_plan_catalog.sql on
-- a restored baseline. Run after scripts/test-schema-baseline.mjs (the baseline
-- re-application there requires the seed data to be untouched).
\ir ../migrations/20261119120000_weekly_quotas_match_plan_catalog.sql
-- Re-applying is a no-op.
\ir ../migrations/20261119120000_weekly_quotas_match_plan_catalog.sql

DO $$
DECLARE
  v_rows text;
BEGIN
  SELECT string_agg(format('%s/%s=%s', billing_tier, feature, coalesce(weekly_quota::text, 'unlimited')), ',' ORDER BY billing_tier, feature)
  INTO v_rows
  FROM public.feature_policy
  WHERE feature IN ('meetings_recorded', 'meetings_transcription', 'notes_created', 'ai_scheduling')
    AND billing_tier <> 'dev';
  ASSERT v_rows = 'free/meetings_transcription=120,free/notes_created=unlimited,free/meetings_recorded=3,free/ai_scheduling=10,'
    || 'pro/meetings_transcription=480,pro/notes_created=unlimited,pro/meetings_recorded=8,pro/ai_scheduling=60,'
    || 'max/meetings_transcription=1800,max/notes_created=unlimited,max/meetings_recorded=20,max/ai_scheduling=250,'
    || 'team_pro/meetings_transcription=480,team_pro/notes_created=unlimited,team_pro/meetings_recorded=8,team_pro/ai_scheduling=60,'
    || 'team_max/meetings_transcription=1800,team_max/notes_created=unlimited,team_max/meetings_recorded=20,team_max/ai_scheduling=250',
    format('weekly quotas must match PLAN_CATALOG, got %s', v_rows);
  -- Rows stay enabled (disabled = blocked) and the other caps are untouched.
  ASSERT (SELECT bool_and(enabled) FROM public.feature_policy WHERE feature IN ('meetings_recorded', 'meetings_transcription', 'notes_created', 'ai_scheduling')), 'weekly rows must stay enabled';
  ASSERT (SELECT count(*) = 32 FROM public.feature_policy), 'no rows added or removed';
  ASSERT (SELECT max_media_minutes = 30 AND daily_quota = 0 AND monthly_quota = 0 FROM public.feature_policy WHERE billing_tier = 'free' AND feature = 'meetings_transcription'), 'other caps untouched';
  ASSERT (SELECT weekly_quota IS NULL AND NOT enabled FROM public.feature_policy WHERE billing_tier = 'free' AND feature = 'youtube_single'), 'YouTube rows untouched';
END $$;

-- A Free user: notes unlimited, 4th meeting denied, transcription capped at 120.
BEGIN;
INSERT INTO auth.users(id, email) VALUES ('c1111111-1111-4111-8111-111111111111', 'quota-free@example.invalid')
ON CONFLICT DO NOTHING;
DO $$
DECLARE
  v_user uuid := 'c1111111-1111-4111-8111-111111111111';
  v_decision jsonb;
  i integer;
BEGIN
  ASSERT public.effective_billing_tier(v_user) IS NULL OR public.effective_billing_tier(v_user) = 'free', 'test user must be on Free';
  FOR i IN 1..60 LOOP
    v_decision := public.reserve_weekly_feature_usage_for_user(v_user, 'notes_created', 1, 'quota-test:note:' || i, '{}'::jsonb);
    ASSERT (v_decision ->> 'allowed')::boolean, format('note %s must be allowed (unlimited): %s', i, v_decision);
    ASSERT v_decision -> 'limit' = 'null'::jsonb, format('notes limit must be null: %s', v_decision);
    ASSERT v_decision ->> 'reservationId' IS NOT NULL, 'unlimited notes still record a reservation';
  END LOOP;

  FOR i IN 1..3 LOOP
    v_decision := public.reserve_weekly_feature_usage_for_user(v_user, 'meetings_recorded', 1, 'quota-test:meeting:' || i, '{}'::jsonb);
    ASSERT (v_decision ->> 'allowed')::boolean, format('meeting %s must be allowed: %s', i, v_decision);
  END LOOP;
  v_decision := public.reserve_weekly_feature_usage_for_user(v_user, 'meetings_recorded', 1, 'quota-test:meeting:4', '{}'::jsonb);
  ASSERT NOT (v_decision ->> 'allowed')::boolean AND (v_decision ->> 'limit')::int = 3, format('4th meeting must be denied at 3: %s', v_decision);

  v_decision := public.reserve_weekly_feature_usage_for_user(v_user, 'meetings_transcription', 120, 'quota-test:minutes:1', '{}'::jsonb);
  ASSERT (v_decision ->> 'allowed')::boolean, format('120 minutes must be allowed: %s', v_decision);
  v_decision := public.reserve_weekly_feature_usage_for_user(v_user, 'meetings_transcription', 1, 'quota-test:minutes:2', '{}'::jsonb);
  ASSERT NOT (v_decision ->> 'allowed')::boolean AND (v_decision ->> 'limit')::int = 120, format('minute 121 must be denied: %s', v_decision);
END $$;
ROLLBACK;
