-- Behavioural check of 20261120130000_credits_shadow_meter.sql (CRD-001..004)
-- on a restored baseline. Re-applying is a no-op.
\ir ../migrations/20261120130000_credits_shadow_meter.sql
\ir ../migrations/20261120130000_credits_shadow_meter.sql

INSERT INTO auth.users(id, email) VALUES ('c3333333-3333-4333-8333-333333333333', 'credits-shadow@example.invalid')
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  v_user uuid := 'c3333333-3333-4333-8333-333333333333';
  v_first uuid;
  v_second uuid;
  v_row record;
BEGIN
  ASSERT (SELECT count(*) FROM public.credit_tariffs WHERE version = 1) = 4, 'four version-1 tariffs';
  ASSERT (SELECT string_agg(billing_tier::text || '=' || monthly_credits, ',' ORDER BY billing_tier::text) FROM public.credit_plan_grants)
    = 'free=100,max=1200,pro=500,team_max=1200,team_pro=500', 'proposed grants by internal tier';

  v_first := public.record_credit_shadow_operation(v_user, 'ai_scheduling', 'app', 'ai-scheduling:r1', 1, NULL, 1, 3, 0.0012, '{}'::jsonb, '{}'::jsonb, false);
  v_second := public.record_credit_shadow_operation(v_user, 'ai_scheduling', 'app', 'ai-scheduling:r1', 1, NULL, 9, 27, NULL, '{}'::jsonb, '{}'::jsonb, false);
  ASSERT v_first = v_second, 'same key returns the same operation';
  SELECT * INTO v_row FROM public.credit_operations WHERE id = v_first;
  ASSERT v_row.actual_credits = 3 AND v_row.units = 1 AND v_row.mode = 'shadow' AND v_row.status = 'shadow', 'repeat without replace is a no-op';
  ASSERT (SELECT count(*) FROM public.credit_wallets WHERE account_id = v_user) = 1, 'one shadow wallet';

  PERFORM public.record_credit_shadow_operation(v_user, 'meeting_transcription', 'app', 'meeting-transcription:m1', 1, NULL, 2, 4, 0.006, '{}'::jsonb, '{"measure": 90}'::jsonb, true);
  PERFORM public.record_credit_shadow_operation(v_user, 'meeting_transcription', 'app', 'meeting-transcription:m1', 1, NULL, 3, 6, 0.009, '{}'::jsonb, '{"measure": 150}'::jsonb, true);
  ASSERT (SELECT actual_credits FROM public.credit_operations WHERE idempotency_key = 'meeting-transcription:m1') = 6, 'replace recomputes';
  -- An older, smaller snapshot finishing last does not move the total backwards.
  PERFORM public.record_credit_shadow_operation(v_user, 'meeting_transcription', 'app', 'meeting-transcription:m1', 1, NULL, 1, 2, 0.003, '{}'::jsonb, '{"measure": 60}'::jsonb, true);
  ASSERT (SELECT actual_credits FROM public.credit_operations WHERE idempotency_key = 'meeting-transcription:m1') = 6, 'replace is monotonic';
  ASSERT (SELECT count(*) FROM public.credit_operations) = 2, 'two operations';

  BEGIN
    PERFORM public.record_credit_shadow_operation(v_user, 'ai_scheduling', 'client_says_agent', 'bad-origin', 1, NULL, 1, 3, NULL, '{}'::jsonb, '{}'::jsonb, false);
    RAISE EXCEPTION 'unknown origin must be rejected';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.record_credit_shadow_operation(v_user, 'ai_scheduling', 'app', 'negative', 1, NULL, 1, -1, NULL, '{}'::jsonb, '{}'::jsonb, false);
    RAISE EXCEPTION 'negative credits must be rejected';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

-- Clients have no access.
DO $$
BEGIN
  ASSERT NOT has_table_privilege('authenticated', 'public.credit_operations', 'SELECT'), 'authenticated cannot read operations';
  ASSERT NOT has_table_privilege('anon', 'public.credit_wallets', 'SELECT'), 'anon cannot read wallets';
  ASSERT has_table_privilege('service_role', 'public.credit_tariffs', 'SELECT'), 'service role reads tariffs';
  ASSERT has_table_privilege('service_role', 'public.credit_operations', 'INSERT'), 'service role writes operations';
  ASSERT NOT has_function_privilege('authenticated', 'public.record_credit_shadow_operation(uuid, text, text, text, integer, text, numeric, integer, numeric, jsonb, jsonb, boolean)', 'EXECUTE'), 'authenticated cannot record';
  ASSERT (SELECT bool_and(relrowsecurity) FROM pg_class WHERE relname LIKE 'credit\_%' AND relkind = 'r'), 'RLS on every credit table';
END $$;

DELETE FROM public.credit_operations;
DELETE FROM public.credit_wallets WHERE account_id = 'c3333333-3333-4333-8333-333333333333';
