/*
  # Schedule reminders-dispatch edge function every minute

  Replaces Vercel cron for /api/reminders/dispatch.
*/

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_namespace WHERE nspname = 'cron'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'reminders-dispatch'
    ) THEN
      PERFORM cron.unschedule('reminders-dispatch');
    END IF;

    PERFORM cron.schedule(
      'reminders-dispatch',
      '*/1 * * * *',
      $job$
      SELECT net.http_post(
        url := current_setting('app.supabase_functions_url') || '/reminders-dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.service_role_key')
        ),
        body := '{}'::jsonb
      );
      $job$
    );
  ELSE
    RAISE NOTICE 'cron schema not found (pg_cron not enabled); skipping reminders-dispatch schedule.';
  END IF;
END $$;
