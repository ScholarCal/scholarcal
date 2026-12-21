-- Retained version already recorded in the live project's migration ledger.
-- Historical SQL: supabase/migrations_archive/20260917120000_early_supporter_campaign_offers.sql
-- Fresh databases receive its complete schema from the canonical baseline.
DO $recorded_history$
BEGIN
  IF to_regclass('public.user_events') IS NOT NULL THEN
    RAISE EXCEPTION 'Historical version 20260917120000 is missing from this existing database ledger. Verify the target and migration history before continuing.';
  END IF;
END
$recorded_history$;
