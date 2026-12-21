/*
  # Poll outbound agent-to-agent proposals every minute

  Nothing ever called /api/a2a/poll. Outbound proposals sat at attempts = 0 with
  last_polled_at NULL for as long as they existed, so the sender's chat showed a
  spinner that could never resolve: the answer from the other agent was never
  fetched. A proposal sent on 2026-09-17 was still unpolled hours later.

  Scheduled from Postgres rather than Vercel because both Vercel cron slots are
  taken by daily jobs on the current plan, and a proposal that takes a day to
  update is not a proposal. Copies the pattern proven live by
  20260904130000_schedule_subscription_sync_via_vault.sql: pg_cron + pg_net,
  with the secret read from Vault at execution time (cron.job.command is
  world-readable, so the key must never be written into it).

  The endpoint accepts this header (app/api/a2a/poll/route.ts); the same Vault
  secret already authenticates the feed-sync job.
*/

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

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'poll-a2a-outbound') THEN
    PERFORM cron.unschedule('poll-a2a-outbound');
  END IF;

  PERFORM cron.schedule(
    'poll-a2a-outbound',
    '* * * * *',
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
        body := '{"limit":25}'::jsonb,
        timeout_milliseconds := 25000
      );
      $job$,
      app_url || '/api/a2a/poll'
    )
  );
END $$;
