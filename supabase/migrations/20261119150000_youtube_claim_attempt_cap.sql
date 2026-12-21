-- YouTube summary queue: attempt cap and explicit tier priority (MTG-017).
--
-- 1. Attempt cap. A worker that dies mid-item (timeout, OOM, redeploy) leaves
--    the item 'processing' with an expired lease, and the claim RPC re-leased
--    such items forever. An item whose lease expired after its 3rd attempt is
--    now marked failed with a reason, and its job's counters/status settle the
--    same way settle_youtube_summary_item does.
-- 2. Tier priority. Claims ordered by the queue_tier enum's declaration order
--    (dev, max, pro, free, ...). That happens to be right today, but it is
--    implicit; the order is now an explicit CASE: dev/max, then pro/team,
--    then everyone else.
--
-- Signature, return columns, SECURITY DEFINER, search_path and grants are
-- unchanged. Additive: CREATE OR REPLACE only, no data or schema changes.
--
-- Rollback: re-run the claim_youtube_summary_item definition from
-- 20261012083254_scholarcal_schema_baseline.sql.

CREATE OR REPLACE FUNCTION public.claim_youtube_summary_item(p_lease_token uuid, p_lease_seconds integer DEFAULT 900)
 RETURNS TABLE(item_id uuid, job_id uuid, user_id uuid, video_id text, video_url text, title text, lease_token uuid, attempt_count integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_max_attempts CONSTANT integer := 3;
  v_item public.youtube_summary_job_items%ROWTYPE;
  v_job_id uuid;
  v_job_ids uuid[];
BEGIN
  -- Retire items whose final lease expired. SKIP LOCKED so a concurrent
  -- claimer never waits on rows another invocation is already handling.
  WITH exhausted AS (
    UPDATE public.youtube_summary_job_items AS dead
    SET status = 'failed',
        error = 'Stopped after ' || dead.attempt_count || ' attempts: the worker never finished this video (its lease expired each time).',
        lease_token = NULL,
        lease_expires_at = NULL,
        updated_at = now()
    WHERE dead.id IN (
      SELECT stale.id
      FROM public.youtube_summary_job_items stale
      WHERE stale.status = 'processing'
        AND stale.lease_expires_at < now()
        AND stale.attempt_count >= v_max_attempts
      FOR UPDATE SKIP LOCKED
    )
    RETURNING dead.job_id
  )
  SELECT array_agg(DISTINCT exhausted.job_id) INTO v_job_ids FROM exhausted;

  FOREACH v_job_id IN ARRAY COALESCE(v_job_ids, ARRAY[]::uuid[])
  LOOP
    -- Same aggregation as settle_youtube_summary_item.
    UPDATE public.youtube_summary_jobs j
    SET processed_items = counts.processed,
        succeeded_items = counts.succeeded,
        failed_items = counts.failed,
        status = CASE
          WHEN counts.remaining = 0 AND counts.succeeded = 0 AND counts.failed > 0 THEN 'failed'
          WHEN counts.remaining = 0 THEN 'completed'
          ELSE 'processing'
        END,
        last_error = CASE WHEN counts.failed > 0 THEN counts.failed || ' item(s) failed' ELSE NULL END,
        updated_at = now()
    FROM (
      SELECT items.job_id,
             count(*) FILTER (WHERE items.status IN ('completed', 'failed'))::INTEGER AS processed,
             count(*) FILTER (WHERE items.status = 'completed')::INTEGER AS succeeded,
             count(*) FILTER (WHERE items.status = 'failed')::INTEGER AS failed,
             count(*) FILTER (WHERE items.status IN ('queued', 'processing'))::INTEGER AS remaining
      FROM public.youtube_summary_job_items items
      WHERE items.job_id = v_job_id
      GROUP BY items.job_id
    ) counts
    WHERE j.id = counts.job_id;
  END LOOP;

  SELECT i.* INTO v_item
  FROM public.youtube_summary_job_items i
  JOIN public.youtube_summary_jobs j ON j.id = i.job_id
  WHERE (
      i.status = 'queued'
      OR (i.status = 'processing' AND i.lease_expires_at < now() AND i.attempt_count < v_max_attempts)
    )
    AND j.status IN ('queued', 'processing')
    AND (j.available_after IS NULL OR j.available_after <= now())
  ORDER BY
    CASE
      WHEN j.queue_tier::text IN ('dev', 'max', 'team_max') THEN 0
      WHEN j.queue_tier::text IN ('pro', 'team_pro', 'team') THEN 1
      ELSE 2
    END,
    i.created_at
  FOR UPDATE OF i SKIP LOCKED
  LIMIT 1;

  IF v_item.id IS NULL THEN RETURN; END IF;

  UPDATE public.youtube_summary_job_items AS claimed
  SET status = 'processing',
      lease_token = p_lease_token,
      lease_expires_at = now() + make_interval(secs => LEAST(GREATEST(p_lease_seconds, 60), 3600)),
      attempt_count = claimed.attempt_count + 1,
      error = NULL,
      updated_at = now()
  WHERE claimed.id = v_item.id;

  UPDATE public.youtube_summary_jobs
  SET status = 'processing', updated_at = now()
  WHERE id = v_item.job_id AND status = 'queued';

  RETURN QUERY
  SELECT i.id, i.job_id, i.user_id, i.video_id, i.video_url, i.title,
         i.lease_token, i.attempt_count
  FROM public.youtube_summary_job_items i
  WHERE i.id = v_item.id;
END;
$function$;

ALTER FUNCTION public.claim_youtube_summary_item(p_lease_token uuid, p_lease_seconds integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_youtube_summary_item(p_lease_token uuid, p_lease_seconds integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_youtube_summary_item(p_lease_token uuid, p_lease_seconds integer) TO service_role;
