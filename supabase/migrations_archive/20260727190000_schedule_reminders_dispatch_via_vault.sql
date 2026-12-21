/*
  Schedule the reminders-dispatch edge function, reading credentials from Vault.

  Why this replaces 20260331015500:

  That migration scheduled the same job but read its URL and service-role key
  from `current_setting('app.supabase_functions_url')` and
  `current_setting('app.service_role_key')`. Those are database-level custom
  parameters, and on Supabase the `postgres` role is not superuser and cannot
  set them — so they were never set, and the job would have failed on every run
  even if pg_cron had been enabled. It wasn't: pg_cron was never installed
  either, so nothing was ever scheduled and no reminder has ever been delivered.
  notification_queue had jobs days past due, still pending, attempts = 0.

  Credentials live in Vault rather than being inlined into the job body, because
  `cron.job.command` is readable by anyone who can read that table.

  It authenticates with the function's own INTERNAL_API_KEY (x-internal-api-key)
  rather than a service-role bearer. Two reasons: the service-role key in
  .env.local no longer matches the one injected into the function, so the bearer
  path 401s; and a purpose-scoped dispatch key that can only trigger reminders is
  a far smaller blast radius than a service-role JWT, which is a full database
  bypass. The function is deployed with --no-verify-jwt and performs its own
  authorization.

  Idempotent: unschedules an existing job of the same name before scheduling.
*/

-- Both are required: pg_cron to schedule, pg_net for the outbound HTTP call.
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
DECLARE
  functions_url text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    RAISE NOTICE 'pg_cron not available; skipping reminders-dispatch schedule.';
    RETURN;
  END IF;

  SELECT decrypted_secret INTO functions_url
  FROM vault.decrypted_secrets WHERE name = 'supabase_functions_url';

  IF functions_url IS NULL THEN
    RAISE NOTICE 'Vault secret supabase_functions_url missing; skipping schedule.';
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'reminders-dispatch') THEN
    PERFORM cron.unschedule('reminders-dispatch');
  END IF;

  -- The key is resolved from Vault at execution time, so it never appears in
  -- the stored command.
  PERFORM cron.schedule(
    'reminders-dispatch',
    '* * * * *',
    format(
      $job$
      SELECT net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-internal-api-key', (
            SELECT decrypted_secret FROM vault.decrypted_secrets
            WHERE name = 'reminders_dispatch_key'
          )
        ),
        body := '{}'::jsonb
      );
      $job$,
      functions_url || '/reminders-dispatch'
    )
  );
END $$;
