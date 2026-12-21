/*
  # Schedule auto-canvas-sync edge function every 30 minutes
*/

-- Remove existing job with same name (idempotent)
SELECT cron.unschedule('auto-canvas-sync')
  WHERE EXISTS (
    SELECT 1 FROM cron.job WHERE jobname = 'auto-canvas-sync'
  );

-- Schedule auto-canvas-sync every 30 minutes
SELECT cron.schedule(
  'auto-canvas-sync',
  '*/30 * * * *',
  $$
    SELECT net.http_post(
      url := current_setting('app.supabase_functions_url') || '/auto-canvas-sync',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || current_setting('app.service_role_key')
      ),
      body := '{}'::jsonb
    );
  $$
);
