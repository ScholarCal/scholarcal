/*
  # Schedule auto-automation-runner edge function every 5 minutes
*/

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_namespace
    WHERE nspname = 'cron'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'auto-automation-runner'
    ) THEN
      PERFORM cron.unschedule('auto-automation-runner');
    END IF;

    PERFORM cron.schedule(
      'auto-automation-runner',
      '*/5 * * * *',
      $job$
      SELECT net.http_post(
        url := current_setting('app.supabase_functions_url') || '/auto-automation-runner',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.service_role_key')
        ),
        body := '{}'::jsonb
      );
      $job$
    );
  ELSE
    RAISE NOTICE 'cron schema not found (pg_cron not enabled); skipping auto-automation-runner schedule.';
  END IF;
END $$;
