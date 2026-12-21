-- Poll remote A2A tasks once per minute through the service-authenticated worker.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'a2a-task-poller') THEN
      PERFORM cron.unschedule('a2a-task-poller');
    END IF;
    PERFORM cron.schedule(
      'a2a-task-poller',
      '*/1 * * * *',
      $job$
      SELECT net.http_post(
        url := current_setting('app.supabase_functions_url') || '/a2a-task-poller',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.service_role_key')
        ),
        body := '{}'::jsonb
      );
      $job$
    );
  ELSE
    RAISE NOTICE 'cron schema not found; skipping a2a-task-poller schedule.';
  END IF;
END $$;
