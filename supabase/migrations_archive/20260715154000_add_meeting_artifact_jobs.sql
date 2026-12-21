-- Durable leases for variable-cost meeting artifacts. Summary,
-- recommendations, and action-item generation each call an upstream model;
-- a meeting status flag alone cannot serialize concurrent HTTP requests.

CREATE TABLE IF NOT EXISTS public.meeting_artifact_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  meeting_id uuid NOT NULL REFERENCES public.meeting_sessions(id) ON DELETE CASCADE,
  artifact_key text NOT NULL CHECK (
    artifact_key IN ('transcription', 'summary', 'recommendations', 'action_items', 'follow_up_events')
  ),
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'succeeded', 'failed')),
  attempt_token uuid,
  lease_expires_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count BETWEEN 1 AND 3),
  result jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(result) = 'object'),
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT meeting_artifact_jobs_identity_unique
    UNIQUE (user_id, meeting_id, artifact_key),
  CONSTRAINT meeting_artifact_jobs_processing_lease
    CHECK (
      (status = 'processing' AND attempt_token IS NOT NULL AND lease_expires_at IS NOT NULL)
      OR
      (status <> 'processing' AND attempt_token IS NULL AND lease_expires_at IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS meeting_artifact_jobs_active_lease_idx
  ON public.meeting_artifact_jobs (status, lease_expires_at)
  WHERE status = 'processing';

ALTER TABLE public.meeting_artifact_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meeting_artifact_jobs_read_own ON public.meeting_artifact_jobs;
CREATE POLICY meeting_artifact_jobs_read_own
  ON public.meeting_artifact_jobs
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

REVOKE INSERT, UPDATE, DELETE, TRUNCATE
  ON public.meeting_artifact_jobs FROM anon, authenticated;
GRANT SELECT ON public.meeting_artifact_jobs TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_meeting_artifact_job(
  p_user_id uuid,
  p_meeting_id uuid,
  p_artifact_key text,
  p_attempt_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  caller_role text := COALESCE(auth.role(), '');
  owner_id uuid;
  v_job public.meeting_artifact_jobs%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  owner_id := CASE WHEN caller_role = 'service_role' THEN p_user_id ELSE caller_id END;
  IF owner_id IS NULL
    OR (caller_role <> 'service_role' AND p_user_id IS DISTINCT FROM caller_id)
  THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_artifact_key IS NULL
    OR p_artifact_key NOT IN ('transcription', 'summary', 'recommendations', 'action_items', 'follow_up_events')
    OR p_attempt_token IS NULL
  THEN
    RAISE EXCEPTION 'Invalid artifact claim' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.meeting_sessions AS meeting
    WHERE meeting.id = p_meeting_id
      AND meeting.user_id = owner_id
      AND meeting.deleted_at IS NULL
      AND (
        meeting.recording_quota_exempt_reason = 'note_import'
        OR EXISTS (
          SELECT 1
          FROM public.feature_usage_reservations AS reservation
          WHERE reservation.id = meeting.usage_reservation_id
            AND reservation.user_id = meeting.user_id
            AND reservation.feature = 'meetings_recorded'::feature_key
            AND reservation.status = 'active'
            AND reservation.units = 1
        )
      )
  ) THEN
    RAISE EXCEPTION 'A recorded-meeting reservation is required for artifact processing' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    owner_id::text || ':' || p_meeting_id::text || ':' || p_artifact_key,
    0
  ));

  SELECT *
  INTO v_job
  FROM public.meeting_artifact_jobs AS job
  WHERE job.user_id = owner_id
    AND job.meeting_id = p_meeting_id
    AND job.artifact_key = p_artifact_key
  FOR UPDATE;

  IF v_job.id IS NOT NULL AND v_job.status = 'succeeded' THEN
    RETURN jsonb_build_object(
      'outcome', 'succeeded',
      'jobId', v_job.id,
      'result', v_job.result,
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NOT NULL
    AND v_job.status = 'processing'
    AND v_job.lease_expires_at > v_now
  THEN
    RETURN jsonb_build_object(
      'outcome', 'processing',
      'jobId', v_job.id,
      'result', v_job.result,
      'retryAfterSeconds', greatest(1, ceil(extract(epoch FROM (v_job.lease_expires_at - v_now)))::integer),
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NOT NULL AND v_job.attempt_count >= 3 THEN
    RETURN jsonb_build_object(
      'outcome', 'exhausted',
      'jobId', v_job.id,
      'result', v_job.result,
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NULL THEN
    INSERT INTO public.meeting_artifact_jobs (
      user_id,
      meeting_id,
      artifact_key,
      status,
      attempt_token,
      lease_expires_at
    ) VALUES (
      owner_id,
      p_meeting_id,
      p_artifact_key,
      'processing',
      p_attempt_token,
      v_now + interval '30 minutes'
    )
    RETURNING * INTO v_job;
  ELSE
    UPDATE public.meeting_artifact_jobs
    SET
      status = 'processing',
      attempt_token = p_attempt_token,
      lease_expires_at = v_now + interval '30 minutes',
      attempt_count = attempt_count + 1,
      failure_reason = NULL,
      completed_at = NULL,
      updated_at = v_now
    WHERE id = v_job.id
    RETURNING * INTO v_job;
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'claimed',
    'jobId', v_job.id,
    'result', v_job.result,
    'leaseExpiresAt', v_job.lease_expires_at,
    'attemptCount', v_job.attempt_count,
    'idempotent', v_job.attempt_count > 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_meeting_artifact_job(uuid, uuid, text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_meeting_artifact_job(uuid, uuid, text, uuid)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.complete_meeting_artifact_job(
  p_user_id uuid,
  p_job_id uuid,
  p_attempt_token uuid,
  p_result jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  caller_role text := COALESCE(auth.role(), '');
  owner_id uuid;
  v_job public.meeting_artifact_jobs%ROWTYPE;
BEGIN
  owner_id := CASE WHEN caller_role = 'service_role' THEN p_user_id ELSE caller_id END;
  IF owner_id IS NULL
    OR (caller_role <> 'service_role' AND p_user_id IS DISTINCT FROM caller_id)
  THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_result IS NULL OR jsonb_typeof(p_result) <> 'object' THEN
    RAISE EXCEPTION 'Artifact result must be an object' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_artifact_jobs
  WHERE id = p_job_id
    AND user_id = owner_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
  THEN
    RETURN jsonb_build_object('completed', false, 'stale', true);
  END IF;

  UPDATE public.meeting_artifact_jobs
  SET
    status = 'succeeded',
    attempt_token = NULL,
    lease_expires_at = NULL,
    result = p_result,
    failure_reason = NULL,
    completed_at = now(),
    updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object('completed', true, 'stale', false, 'jobId', v_job.id);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_meeting_artifact_job(uuid, uuid, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_meeting_artifact_job(uuid, uuid, uuid, jsonb)
  TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fail_meeting_artifact_job(
  p_user_id uuid,
  p_job_id uuid,
  p_attempt_token uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  caller_role text := COALESCE(auth.role(), '');
  owner_id uuid;
  v_job public.meeting_artifact_jobs%ROWTYPE;
BEGIN
  owner_id := CASE WHEN caller_role = 'service_role' THEN p_user_id ELSE caller_id END;
  IF owner_id IS NULL
    OR (caller_role <> 'service_role' AND p_user_id IS DISTINCT FROM caller_id)
  THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_artifact_jobs
  WHERE id = p_job_id
    AND user_id = owner_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
  THEN
    RETURN jsonb_build_object('failed', false, 'stale', true);
  END IF;

  UPDATE public.meeting_artifact_jobs
  SET
    status = 'failed',
    attempt_token = NULL,
    lease_expires_at = NULL,
    failure_reason = NULLIF(left(COALESCE(p_reason, 'artifact_processing_failed'), 500), ''),
    updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object('failed', true, 'stale', false, 'jobId', v_job.id);
END;
$$;

REVOKE ALL ON FUNCTION public.fail_meeting_artifact_job(uuid, uuid, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fail_meeting_artifact_job(uuid, uuid, uuid, text)
  TO authenticated, service_role;

-- Existing durable artifacts must be treated as completed on rollout so a
-- retry after deployment does not purchase the same model output again.
INSERT INTO public.meeting_artifact_jobs (
  user_id, meeting_id, artifact_key, status, attempt_token, lease_expires_at,
  attempt_count, result, completed_at
)
SELECT summary.user_id, summary.meeting_id, 'summary', 'succeeded', NULL, NULL,
  1, jsonb_build_object('style', summary.style), COALESCE(summary.updated_at, summary.created_at)
FROM public.meeting_summaries AS summary
ON CONFLICT (user_id, meeting_id, artifact_key) DO NOTHING;

INSERT INTO public.meeting_artifact_jobs (
  user_id, meeting_id, artifact_key, status, attempt_token, lease_expires_at,
  attempt_count, result, completed_at
)
SELECT recommendation.user_id, recommendation.meeting_id, 'recommendations', 'succeeded', NULL, NULL,
  1, jsonb_build_object('count', count(*)), max(recommendation.created_at)
FROM public.meeting_recommendations AS recommendation
GROUP BY recommendation.user_id, recommendation.meeting_id
ON CONFLICT (user_id, meeting_id, artifact_key) DO NOTHING;

INSERT INTO public.meeting_artifact_jobs (
  user_id, meeting_id, artifact_key, status, attempt_token, lease_expires_at,
  attempt_count, result, completed_at
)
SELECT item.user_id, item.meeting_id, 'action_items', 'succeeded', NULL, NULL,
  1, jsonb_build_object('count', count(*)), max(item.updated_at)
FROM public.meeting_action_items AS item
GROUP BY item.user_id, item.meeting_id
ON CONFLICT (user_id, meeting_id, artifact_key) DO NOTHING;
