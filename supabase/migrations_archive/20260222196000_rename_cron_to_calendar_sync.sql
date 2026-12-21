/*
  # Rename auto-canvas-sync cron to auto-calendar-sync

  Unschedule the Canvas-only cron job and replace with
  a unified job targeting the combined Edge Function.
*/

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_namespace
    WHERE nspname = 'cron'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'auto-canvas-sync'
    ) THEN
      PERFORM cron.unschedule('auto-canvas-sync');
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM cron.job WHERE jobname = 'auto-calendar-sync'
    ) THEN
      PERFORM cron.schedule(
        'auto-calendar-sync',
        '*/30 * * * *',
        $$
        SELECT net.http_post(
          url := current_setting('app.supabase_functions_url')
                 || '/auto-calendar-sync',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || current_setting('app.service_role_key')
          ),
          body := '{}'::jsonb
        );
        $$
      );
    END IF;
  ELSE
    RAISE NOTICE 'cron schema not found (pg_cron not enabled); skipping cron job migration.';
  END IF;
END
$migration$;
