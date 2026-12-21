/*
  # Schedule workflow-dispatch-processor edge function every minute

  Replaces Vercel cron for /api/assistant/workflow/process by moving
  the scheduler trigger to Supabase. The existing Next.js route remains
  the worker implementation for now.
*/

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_namespace WHERE nspname = 'cron'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'workflow-dispatch-processor'
    ) THEN
      PERFORM cron.unschedule('workflow-dispatch-processor');
    END IF;

    PERFORM cron.schedule(
      'workflow-dispatch-processor',
      '*/1 * * * *',
      $job$
      SELECT net.http_post(
        url := current_setting('app.supabase_functions_url') || '/workflow-dispatch-processor',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || current_setting('app.service_role_key')
        ),
        body := '{}'::jsonb
      );
      $job$
    );
  ELSE
    RAISE NOTICE 'cron schema not found (pg_cron not enabled); skipping workflow-dispatch-processor schedule.';
  END IF;
END $$;
