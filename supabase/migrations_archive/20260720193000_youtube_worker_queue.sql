-- Durable, lease-based YouTube work queue shared by single-video and playlist
-- summaries. Binary extraction runs in Cloud Run rather than a Vercel function.

ALTER TABLE public.youtube_summary_jobs
  ADD COLUMN IF NOT EXISTS job_type TEXT NOT NULL DEFAULT 'playlist'
    CHECK (job_type IN ('single', 'playlist')),
  ADD COLUMN IF NOT EXISTS source_url TEXT,
  ADD COLUMN IF NOT EXISTS action_id UUID;

ALTER TABLE public.youtube_summary_job_items
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lease_token UUID,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS ingestion_method TEXT;

CREATE INDEX IF NOT EXISTS idx_youtube_summary_items_claim
  ON public.youtube_summary_job_items (status, lease_expires_at, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_youtube_summary_jobs_user_action
  ON public.youtube_summary_jobs (user_id, action_id)
  WHERE action_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.claim_youtube_summary_item(
  p_lease_token UUID,
  p_lease_seconds INTEGER DEFAULT 900
)
RETURNS TABLE (
  item_id UUID,
  job_id UUID,
  user_id UUID,
  video_id TEXT,
  video_url TEXT,
  title TEXT,
  lease_token UUID,
  attempt_count INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item public.youtube_summary_job_items%ROWTYPE;
BEGIN
  SELECT i.* INTO v_item
  FROM public.youtube_summary_job_items i
  JOIN public.youtube_summary_jobs j ON j.id = i.job_id
  WHERE (
      i.status = 'queued'
      OR (i.status = 'processing' AND i.lease_expires_at < now())
    )
    AND j.status IN ('queued', 'processing')
    AND (j.available_after IS NULL OR j.available_after <= now())
  ORDER BY j.queue_tier, i.created_at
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
$$;

CREATE OR REPLACE FUNCTION public.settle_youtube_summary_item(
  p_item_id UUID,
  p_lease_token UUID,
  p_status TEXT,
  p_meeting_id UUID DEFAULT NULL,
  p_error TEXT DEFAULT NULL,
  p_ingestion_method TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_job_id UUID;
BEGIN
  IF p_status NOT IN ('completed', 'failed') THEN
    RAISE EXCEPTION 'invalid terminal YouTube item status';
  END IF;

  UPDATE public.youtube_summary_job_items
  SET status = p_status,
      meeting_id = p_meeting_id,
      error = left(p_error, 2000),
      ingestion_method = p_ingestion_method,
      lease_token = NULL,
      lease_expires_at = NULL,
      updated_at = now()
  WHERE id = p_item_id
    AND status = 'processing'
    AND lease_token = p_lease_token
  RETURNING job_id INTO v_job_id;

  IF v_job_id IS NULL THEN RETURN false; END IF;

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
    SELECT job_id,
           count(*) FILTER (WHERE status IN ('completed', 'failed'))::INTEGER AS processed,
           count(*) FILTER (WHERE status = 'completed')::INTEGER AS succeeded,
           count(*) FILTER (WHERE status = 'failed')::INTEGER AS failed,
           count(*) FILTER (WHERE status IN ('queued', 'processing'))::INTEGER AS remaining
    FROM public.youtube_summary_job_items
    WHERE job_id = v_job_id
    GROUP BY job_id
  ) counts
  WHERE j.id = counts.job_id;

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_youtube_summary_item(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_youtube_summary_item(UUID, UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_youtube_summary_item(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_youtube_summary_item(UUID, UUID, TEXT, UUID, TEXT, TEXT) TO service_role;
