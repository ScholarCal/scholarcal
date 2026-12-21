-- PRC-010: stopgap weekly transcription caps (owner decision 2026-11-19).
--
-- Lowers only feature_policy.meetings_transcription.weekly_quota, the single
-- value reserve_weekly_feature_usage[_for_user] enforces for meeting audio:
--   free 60 | pro (Plus) 75 | max (Pro) 170 | team_pro 75 | team_max 170
-- Meetings (3 / 8 / 20), AI scheduling (10 / 60 / 250), notes and every YouTube
-- row are untouched. dev stays unlimited (NULL).
--
-- Existing subscribers switch immediately: the owner chose no grandfathering
-- (production had no active paid Stripe or App Store subscription on
-- 2026-11-19). The new cap applies from the next reservation; minutes already
-- used this week count against it.
--
-- Values are pinned to PLAN_CATALOG by
-- lib/billing/weeklyTranscriptionCapsMigration.test.ts.
--
-- Additive and idempotent: UPDATEs existing rows by (billing_tier, feature),
-- only where the value differs. The verify block fails the migration if any
-- target row is missing, disabled or still wrong.
--
-- Rollback (values set by 20261119120000_weekly_quotas_match_plan_catalog.sql):
--   UPDATE public.feature_policy p SET weekly_quota = v.q, updated_at = now()
--   FROM (VALUES ('free',120), ('pro',480), ('max',1800), ('team_pro',480), ('team_max',1800))
--     AS v(tier, q)
--   WHERE p.billing_tier = v.tier::billing_tier AND p.feature = 'meetings_transcription'::feature_key;

UPDATE public.feature_policy AS policy
SET weekly_quota = target.weekly_quota,
    updated_at = now()
FROM (VALUES
  ('free',     'meetings_transcription', 60),
  ('pro',      'meetings_transcription', 75),
  ('max',      'meetings_transcription', 170),
  ('team_pro', 'meetings_transcription', 75),
  ('team_max', 'meetings_transcription', 170)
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
    ('free',     'meetings_transcription', 60),
    ('pro',      'meetings_transcription', 75),
    ('max',      'meetings_transcription', 170),
    ('team_pro', 'meetings_transcription', 75),
    ('team_max', 'meetings_transcription', 170)
  ) AS expected(billing_tier, feature, weekly_quota)
  LEFT JOIN public.feature_policy AS policy
    ON policy.billing_tier = expected.billing_tier::billing_tier
    AND policy.feature = expected.feature::feature_key
  WHERE policy.id IS NULL
    OR NOT policy.enabled
    OR policy.weekly_quota IS DISTINCT FROM expected.weekly_quota;

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'meetings_transcription rows missing, disabled or not at the stopgap cap: %', v_bad;
  END IF;
END
$verify$;
