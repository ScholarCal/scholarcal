-- Durable one-minute dispatch and health reporting for Google/Microsoft event
-- replica operations. This is additive: when pg_cron, pg_net, or credentials
-- are absent the migration still applies, no job is installed, and health
-- reports configured=false/healthy=false.

CREATE TABLE IF NOT EXISTS public.provider_operation_scheduler_heartbeats (
  scheduler_id text PRIMARY KEY,
  last_started_at timestamptz,
  last_completed_at timestamptz,
  last_status text NOT NULL DEFAULT 'unknown'
    CHECK (last_status IN ('unknown', 'running', 'healthy', 'failed')),
  last_error text,
  last_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.provider_operation_scheduler_heartbeats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.provider_operation_scheduler_heartbeats FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.provider_operation_scheduler_heartbeats TO service_role;

CREATE OR REPLACE FUNCTION public.heartbeat_provider_operation_scheduler(
  p_scheduler_id text,
  p_phase text,
  p_metrics jsonb DEFAULT '{}'::jsonb,
  p_error text DEFAULT NULL,
  p_now timestamptz DEFAULT now()
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF char_length(COALESCE(p_scheduler_id, '')) NOT BETWEEN 1 AND 120
    OR p_phase NOT IN ('started', 'completed', 'failed') THEN
    RAISE EXCEPTION 'Invalid heartbeat parameters' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.provider_operation_scheduler_heartbeats (
    scheduler_id, last_started_at, last_completed_at, last_status,
    last_error, last_metrics, updated_at
  ) VALUES (
    p_scheduler_id,
    CASE WHEN p_phase = 'started' THEN p_now ELSE NULL END,
    CASE WHEN p_phase IN ('completed', 'failed') THEN p_now ELSE NULL END,
    CASE p_phase WHEN 'started' THEN 'running' WHEN 'completed' THEN 'healthy' ELSE 'failed' END,
    CASE WHEN p_phase = 'failed' THEN left(p_error, 2000) ELSE NULL END,
    COALESCE(p_metrics, '{}'::jsonb),
    p_now
  )
  ON CONFLICT (scheduler_id) DO UPDATE SET
    last_started_at = CASE
      WHEN p_phase = 'started' THEN p_now
      ELSE provider_operation_scheduler_heartbeats.last_started_at
    END,
    last_completed_at = CASE
      WHEN p_phase IN ('completed', 'failed') THEN p_now
      ELSE provider_operation_scheduler_heartbeats.last_completed_at
    END,
    last_status = CASE p_phase
      WHEN 'started' THEN 'running'
      WHEN 'completed' THEN 'healthy'
      ELSE 'failed'
    END,
    last_error = CASE WHEN p_phase = 'failed' THEN left(p_error, 2000) ELSE NULL END,
    last_metrics = COALESCE(p_metrics, '{}'::jsonb),
    updated_at = p_now;
END;
$$;

CREATE OR REPLACE FUNCTION public.provider_operation_scheduler_health(
  p_now timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cron_configured boolean := false;
  v_pg_cron_available boolean := false;
  v_pg_net_available boolean := false;
  v_guc_app_url_configured boolean := false;
  v_guc_internal_key_configured boolean := false;
  v_vault_app_url_configured boolean := false;
  v_vault_internal_key_configured boolean := false;
  v_app_url_configured boolean := false;
  v_internal_key_configured boolean := false;
  v_credential_pair_configured boolean := false;
  v_last_started_at timestamptz;
  v_last_completed_at timestamptz;
  v_last_status text;
  v_last_error text;
  v_last_metrics jsonb := '{}'::jsonb;
  v_pending bigint := 0;
  v_retry bigint := 0;
  v_processing bigint := 0;
  v_failed bigint := 0;
  v_cancelled bigint := 0;
  v_succeeded bigint := 0;
  v_due bigint := 0;
  v_stale_processing bigint := 0;
  v_oldest_due timestamptz;
  v_pending_replicas bigint := 0;
  v_queue_healthy boolean := true;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;

  v_pg_cron_available := to_regclass('cron.job') IS NOT NULL;
  v_pg_net_available := to_regnamespace('net') IS NOT NULL;
  IF v_pg_cron_available THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname = $1 AND active)'
      INTO v_cron_configured
      USING 'calendar-provider-operations-dispatch';
  END IF;

  v_guc_app_url_configured := NULLIF(current_setting('app.scholarcal_app_url', true), '') IS NOT NULL;
  v_guc_internal_key_configured := NULLIF(current_setting('app.internal_api_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $health$
      SELECT
        EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_app_url' AND decrypted_secret <> ''
        ),
        EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_internal_api_key' AND decrypted_secret <> ''
        )
    $health$
    INTO v_vault_app_url_configured, v_vault_internal_key_configured;
  END IF;
  v_app_url_configured := v_guc_app_url_configured OR v_vault_app_url_configured;
  v_internal_key_configured := v_guc_internal_key_configured OR v_vault_internal_key_configured;
  -- Both values must come from the same backend because the cron command reads
  -- one backend atomically. A half-Vault/half-GUC setup is not deployable.
  v_credential_pair_configured :=
    (v_vault_app_url_configured AND v_vault_internal_key_configured)
    OR (v_guc_app_url_configured AND v_guc_internal_key_configured);

  SELECT last_started_at, last_completed_at, last_status, last_error, last_metrics
    INTO v_last_started_at, v_last_completed_at, v_last_status, v_last_error, v_last_metrics
    FROM public.provider_operation_scheduler_heartbeats
   WHERE scheduler_id = 'api-calendar-provider-dispatch';

  SELECT
    count(*) FILTER (WHERE status = 'pending'),
    count(*) FILTER (WHERE status = 'retry'),
    count(*) FILTER (WHERE status = 'processing'),
    count(*) FILTER (WHERE status = 'failed'),
    count(*) FILTER (WHERE status = 'cancelled'),
    count(*) FILTER (WHERE status = 'succeeded'),
    count(*) FILTER (
      WHERE status IN ('pending', 'retry') AND next_attempt_at <= p_now AND attempts < 8
    ),
    count(*) FILTER (
      WHERE status = 'processing' AND locked_at < p_now - interval '2 minutes'
    ),
    min(next_attempt_at) FILTER (
      WHERE status IN ('pending', 'retry') AND next_attempt_at <= p_now AND attempts < 8
    )
    INTO v_pending, v_retry, v_processing, v_failed, v_cancelled, v_succeeded,
         v_due, v_stale_processing, v_oldest_due
    FROM public.event_provider_operations;

  SELECT count(*)
    INTO v_pending_replicas
    FROM public.event_replicas
   WHERE state IN ('pending', 'pending_retry', 'deleting');

  -- A recent burst is expected between one-minute scheduler ticks. Health only
  -- fails once due work is more than five minutes late, or a processing lease
  -- has already exceeded its two-minute recovery window.
  v_queue_healthy := COALESCE(v_stale_processing, 0) = 0
    AND (v_oldest_due IS NULL OR v_oldest_due >= p_now - interval '5 minutes');

  RETURN jsonb_build_object(
    'configured', v_cron_configured,
    'pg_cron_available', v_pg_cron_available,
    'pg_net_available', v_pg_net_available,
    'app_url_configured', v_app_url_configured,
    'internal_key_configured', v_internal_key_configured,
    'credential_pair_configured', v_credential_pair_configured,
    'healthy', v_cron_configured
      AND v_pg_cron_available
      AND v_pg_net_available
      AND v_credential_pair_configured
      AND v_last_completed_at IS NOT NULL
      AND v_last_completed_at >= p_now - interval '3 minutes'
      AND COALESCE(v_last_status, '') IN ('healthy', 'running')
      AND v_queue_healthy,
    'scheduler_id', 'api-calendar-provider-dispatch',
    'last_started_at', v_last_started_at,
    'last_completed_at', v_last_completed_at,
    'last_status', v_last_status,
    'last_error', v_last_error,
    'last_metrics', COALESCE(v_last_metrics, '{}'::jsonb),
    'pending', COALESCE(v_pending, 0),
    'retry', COALESCE(v_retry, 0),
    'processing', COALESCE(v_processing, 0),
    'failed', COALESCE(v_failed, 0),
    'cancelled', COALESCE(v_cancelled, 0),
    'succeeded', COALESCE(v_succeeded, 0),
    'due', COALESCE(v_due, 0),
    'stale_processing', COALESCE(v_stale_processing, 0),
    'oldest_due_at', v_oldest_due,
    'queue_healthy', v_queue_healthy,
    'due_backlog_threshold_seconds', 300,
    'pending_replicas', COALESCE(v_pending_replicas, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.configure_provider_operation_scheduler()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_guc_app_url_configured boolean := false;
  v_guc_internal_key_configured boolean := false;
  v_vault_app_url_configured boolean := false;
  v_vault_internal_key_configured boolean := false;
  v_use_vault boolean := false;
  v_command text;
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('', 'service_role') THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF to_regclass('cron.job') IS NULL OR to_regnamespace('net') IS NULL THEN
    RETURN false;
  END IF;

  -- Remove stale definitions before evaluating current configuration. This
  -- prevents a rotated or deleted key from leaving an apparently active job.
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'calendar-provider-operations-dispatch') THEN
    PERFORM cron.unschedule('calendar-provider-operations-dispatch');
  END IF;

  v_guc_app_url_configured := NULLIF(current_setting('app.scholarcal_app_url', true), '') IS NOT NULL;
  v_guc_internal_key_configured := NULLIF(current_setting('app.internal_api_key', true), '') IS NOT NULL;
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    EXECUTE $configured$
      SELECT
        EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_app_url' AND decrypted_secret <> ''
        ),
        EXISTS (
          SELECT 1 FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_internal_api_key' AND decrypted_secret <> ''
        )
    $configured$
    INTO v_vault_app_url_configured, v_vault_internal_key_configured;
    v_use_vault := v_vault_app_url_configured AND v_vault_internal_key_configured;
  END IF;
  IF NOT v_use_vault
    AND NOT (v_guc_app_url_configured AND v_guc_internal_key_configured) THEN
    RETURN false;
  END IF;

  IF v_use_vault THEN
    v_command := $command$
      SELECT net.http_post(
        url := rtrim((
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name = 'scholarcal_app_url'
        ), '/') || '/api/calendar-operations/dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-internal-api-key', (
            SELECT decrypted_secret FROM vault.decrypted_secrets
            WHERE name = 'scholarcal_internal_api_key'
          )
        ),
        body := '{"limit":25}'::jsonb
      );
    $command$;
  ELSE
    v_command := $command$
      SELECT net.http_post(
        url := rtrim(current_setting('app.scholarcal_app_url'), '/') || '/api/calendar-operations/dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-internal-api-key', current_setting('app.internal_api_key')
        ),
        body := '{"limit":25}'::jsonb
      );
    $command$;
  END IF;

  PERFORM cron.schedule(
    'calendar-provider-operations-dispatch',
    '*/1 * * * *',
    v_command
  );
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.heartbeat_provider_operation_scheduler(text, text, jsonb, text, timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.provider_operation_scheduler_health(timestamptz)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.configure_provider_operation_scheduler()
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.heartbeat_provider_operation_scheduler(text, text, jsonb, text, timestamptz)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.provider_operation_scheduler_health(timestamptz)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.configure_provider_operation_scheduler()
  TO service_role;

-- Configure immediately if operations provisioned Vault/GUC values before the
-- release. Otherwise the scheduler remains deliberately absent and unhealthy
-- until configuration is supplied and this function is called again.
SELECT public.configure_provider_operation_scheduler();
