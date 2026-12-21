ALTER TABLE public.calendar_integrations ADD COLUMN IF NOT EXISTS last_sync_error text;

-- One request per integration, so a slow course import cannot block other accounts.
-- Resolve the existing subscription cron secret at execution time.
DO $migration$
BEGIN
  IF to_regnamespace('cron') IS NULL OR to_regnamespace('vault') IS NULL
     OR NOT EXISTS (SELECT FROM pg_extension WHERE extname = 'pg_net') THEN
    RAISE NOTICE 'Provider sync requires pg_cron, Vault and pg_net';
    RETURN;
  END IF;
  IF (SELECT count(DISTINCT name) FROM vault.decrypted_secrets
      WHERE name IN ('app_base_url', 'subscription_sync_key') AND decrypted_secret <> '') <> 2 THEN
    RAISE NOTICE 'Missing provider sync Vault settings';
    RETURN;
  END IF;

  -- Named schedule replaces the legacy GUC-based job if present.
  PERFORM cron.schedule('auto-calendar-sync', '*/30 * * * *', $job$
    SELECT net.http_post(
      url := rtrim((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'app_base_url'), '/')
        || '/api/cron/sync-integration',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-api-key',
        (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'subscription_sync_key')),
      body := jsonb_build_object('integrationId', id),
      timeout_milliseconds := 60000
    )
    FROM public.calendar_integrations
    WHERE status = 'active' AND user_id IS NOT NULL AND provider IN ('google', 'microsoft', 'canvas');
  $job$);
END $migration$;
