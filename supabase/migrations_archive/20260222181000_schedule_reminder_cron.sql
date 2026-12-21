/*
  # Schedule send-sms-reminders edge function via pg_cron

  Prerequisites — run these once as superuser BEFORE applying this migration:

    ALTER DATABASE postgres
      SET app.supabase_functions_url = 'https://<your-project-ref>.supabase.co/functions/v1';

    ALTER DATABASE postgres
      SET app.service_role_key = '<your-service-role-key>';

  Then reconnect (or run `SELECT pg_reload_conf();`) to pick up the settings.

  Extensions required:
    - pg_cron  (available on Supabase Pro; request via dashboard if not enabled)
    - pg_net   (Supabase's async HTTP extension — enabled by default on all plans)
*/

-- Enable extensions (idempotent)
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Remove existing job with the same name if it exists (safe re-run)
SELECT cron.unschedule('send-sms-reminders')
  WHERE EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'send-sms-reminders'
  );

-- Schedule: every 15 minutes
SELECT cron.schedule(
  'send-sms-reminders',
  '*/15 * * * *',
  $$
    SELECT net.http_post(
      url     := current_setting('app.supabase_functions_url') || '/send-sms-reminders',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || current_setting('app.service_role_key')
      ),
      body    := '{}'::jsonb
    );
  $$
);
