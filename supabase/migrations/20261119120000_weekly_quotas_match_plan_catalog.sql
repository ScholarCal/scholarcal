-- PRC-002: enforced weekly allowances match the pricing cards (PLAN_CATALOG).
--
-- reserve_weekly_feature_usage[_for_user] reads ONLY feature_policy.enabled and
-- feature_policy.weekly_quota for the caller's effective tier:
--   * enabled row, weekly_quota NULL  -> unlimited (allowed, reservation kept)
--   * enabled row, weekly_quota N     -> N units per week, then USAGE_LIMIT_REACHED
--   * missing row or enabled = false  -> limit 0, i.e. BLOCKED
-- So "unlimited notes" is weekly_quota = NULL on an enabled row. Disabling or
-- deleting the row would block every note instead.
--
-- daily_quota, monthly_quota and max_media_minutes on meetings_transcription
-- are not read by any SQL function or application code (meeting audio is
-- metered only through the weekly reservation; lib/billing/mediaEntitlements.ts
-- gates YouTube with its own constants). They cannot cap the advertised weekly
-- minutes, so this migration leaves them, and every YouTube row, untouched.
--
-- Target (internal key = name users see; team tiers mirror their plan):
--   meetings_recorded        free 3   | pro (Plus) 8   | max (Pro) 20   | team_pro 8   | team_max 20
--   meetings_transcription   free 120 | pro 480        | max 1800       | team_pro 480 | team_max 1800
--   notes_created            NULL (unlimited) on free, pro, max, team_pro, team_max
--   ai_scheduling            already 10 / 60 / 250 (not touched)
-- Week = Monday 00:00 UTC. Values are pinned to PLAN_CATALOG by
-- lib/billing/weeklyQuotasCatalogMigration.test.ts.
--
-- Additive and idempotent: UPDATEs existing rows by (billing_tier, feature),
-- only where the value differs; re-running changes nothing. The final block
-- fails the migration if any target row is missing, disabled or still wrong,
-- because a missing/disabled row blocks the feature rather than freeing it.
--
-- Rollback (previous production values, read 2026-11-19):
--   UPDATE public.feature_policy p SET weekly_quota = v.q, updated_at = now()
--   FROM (VALUES
--     ('free','meetings_recorded',1), ('pro','meetings_recorded',4), ('max','meetings_recorded',12),
--     ('team_pro','meetings_recorded',4), ('team_max','meetings_recorded',12),
--     ('free','meetings_transcription',30), ('pro','meetings_transcription',180),
--     ('max','meetings_transcription',480), ('team_pro','meetings_transcription',180),
--     ('team_max','meetings_transcription',480),
--     ('free','notes_created',10), ('pro','notes_created',40), ('max','notes_created',100),
--     ('team_pro','notes_created',40), ('team_max','notes_created',100)
--   ) AS v(tier, feature, q)
--   WHERE p.billing_tier = v.tier::billing_tier AND p.feature = v.feature::feature_key;

UPDATE public.feature_policy AS policy
SET weekly_quota = target.weekly_quota,
    updated_at = now()
FROM (VALUES
  ('free',     'meetings_recorded',      3),
  ('pro',      'meetings_recorded',      8),
  ('max',      'meetings_recorded',      20),
  ('team_pro', 'meetings_recorded',      8),
  ('team_max', 'meetings_recorded',      20),
  ('free',     'meetings_transcription', 120),
  ('pro',      'meetings_transcription', 480),
  ('max',      'meetings_transcription', 1800),
  ('team_pro', 'meetings_transcription', 480),
  ('team_max', 'meetings_transcription', 1800),
  ('free',     'notes_created',          NULL::integer),
  ('pro',      'notes_created',          NULL::integer),
  ('max',      'notes_created',          NULL::integer),
  ('team_pro', 'notes_created',          NULL::integer),
  ('team_max', 'notes_created',          NULL::integer)
) AS target(billing_tier, feature, weekly_quota)
WHERE policy.billing_tier = target.billing_tier::billing_tier
  AND policy.feature = target.feature::feature_key
  AND policy.weekly_quota IS DISTINCT FROM target.weekly_quota;

DO $verify$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(format('%s/%s', expected.billing_tier, expected.feature), ', ')
  INTO v_bad
  FROM (VALUES
    ('free',     'meetings_recorded',      3),
    ('pro',      'meetings_recorded',      8),
    ('max',      'meetings_recorded',      20),
    ('team_pro', 'meetings_recorded',      8),
    ('team_max', 'meetings_recorded',      20),
    ('free',     'meetings_transcription', 120),
    ('pro',      'meetings_transcription', 480),
    ('max',      'meetings_transcription', 1800),
    ('team_pro', 'meetings_transcription', 480),
    ('team_max', 'meetings_transcription', 1800),
    ('free',     'notes_created',          NULL::integer),
    ('pro',      'notes_created',          NULL::integer),
    ('max',      'notes_created',          NULL::integer),
    ('team_pro', 'notes_created',          NULL::integer),
    ('team_max', 'notes_created',          NULL::integer)
  ) AS expected(billing_tier, feature, weekly_quota)
  LEFT JOIN public.feature_policy AS policy
    ON policy.billing_tier = expected.billing_tier::billing_tier
    AND policy.feature = expected.feature::feature_key
  WHERE policy.id IS NULL
    OR NOT policy.enabled
    OR policy.weekly_quota IS DISTINCT FROM expected.weekly_quota;

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'feature_policy rows missing, disabled or not at the plan catalog value: %', v_bad;
  END IF;
END
$verify$;
