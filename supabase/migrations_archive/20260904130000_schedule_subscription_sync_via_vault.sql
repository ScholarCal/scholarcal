-- Run the calendar-feed sync every 30 minutes.
--
-- Deliberately pg_cron and not a Vercel cron: both Vercel slots are taken by
-- once-daily jobs, which is the Hobby-plan shape, and this has to run every 30
-- minutes to be worth having.
--
-- Copies 20260727190000_schedule_reminders_dispatch_via_vault.sql, which is the
-- only scheduling pattern in this project confirmed to actually work.
-- Production currently has exactly one live cron job — the earlier migrations
-- that appear to schedule auto-calendar-sync and others relied on
-- current_setting('app.supabase_functions_url'), a GUC postgres cannot set on
-- Supabase, so they silently scheduled nothing.
--
-- The target is the Next.js route rather than an edge function: the .ics
-- parser, the dedup rules and the reminder fan-out are all TypeScript already,
-- and reimplementing them in Deno would be two copies to keep in agreement.
--
-- `cron.job.command` is world-readable, so the key is resolved from Vault at
-- execution time and never appears in the stored command. The app URL is not a
-- secret and is read from Vault only so that a preview deployment can point
-- somewhere else without editing this migration.

DO $$
DECLARE
  app_url text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    RAISE NOTICE 'pg_cron is not installed; skipping schedule.';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'pg_net is not installed; skipping schedule.';
    RETURN;
  END IF;

  SELECT decrypted_secret INTO app_url
  FROM vault.decrypted_secrets WHERE name = 'app_base_url';

  IF app_url IS NULL THEN
    RAISE NOTICE 'Vault secret app_base_url missing; skipping schedule.';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'subscription_sync_key') THEN
    RAISE NOTICE 'Vault secret subscription_sync_key missing; skipping schedule.';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'sync-calendar-subscriptions') THEN
    PERFORM cron.unschedule('sync-calendar-subscriptions');
  END IF;

  PERFORM cron.schedule(
    'sync-calendar-subscriptions',
    '*/30 * * * *',
    format(
      $job$
      SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-internal-api-key', (
            SELECT decrypted_secret FROM vault.decrypted_secrets
            WHERE name = 'subscription_sync_key'
          )
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 55000
      );
      $job$,
      app_url || '/api/cron/sync-subscriptions'
    )
  );
END $$;
