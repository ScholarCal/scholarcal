-- Durable, per-segment transcription claims. A quota reservation alone is
-- idempotent for accounting, but it does not prevent two concurrent HTTP
-- requests from both calling the transcription provider. These jobs serialize
-- work by (user, meeting, segment), bind the claim to the audio digest, and use
-- a leased attempt token so only the active server request may settle it.

CREATE TABLE IF NOT EXISTS public.meeting_audio_segment_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  meeting_id uuid NOT NULL REFERENCES public.meeting_sessions(id) ON DELETE CASCADE,
  segment_index integer NOT NULL CHECK (segment_index BETWEEN 0 AND 100000),
  audio_sha256 text NOT NULL CHECK (audio_sha256 ~ '^[0-9a-f]{64}$'),
  verified_duration_seconds numeric(10,3) NOT NULL
    CHECK (verified_duration_seconds > 0 AND verified_duration_seconds <= 90),
  units integer NOT NULL CHECK (units > 0),
  usage_reservation_id uuid
    REFERENCES public.feature_usage_reservations(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'processing'
    CHECK (status IN ('processing', 'succeeded', 'failed')),
  attempt_token uuid,
  lease_expires_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
  transcript_text text,
  transcribe_code text,
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT meeting_audio_segment_jobs_identity_unique
    UNIQUE (user_id, meeting_id, segment_index),
  CONSTRAINT meeting_audio_segment_jobs_processing_lease
    CHECK (
      (status = 'processing' AND attempt_token IS NOT NULL AND lease_expires_at IS NOT NULL)
      OR
      (status <> 'processing' AND attempt_token IS NULL AND lease_expires_at IS NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS meeting_audio_segment_jobs_reservation_unique
  ON public.meeting_audio_segment_jobs (usage_reservation_id)
  WHERE usage_reservation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS meeting_audio_segment_jobs_lease_idx
  ON public.meeting_audio_segment_jobs (status, lease_expires_at)
  WHERE status = 'processing';

ALTER TABLE public.meeting_audio_segment_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS meeting_audio_segment_jobs_read_own
  ON public.meeting_audio_segment_jobs;
CREATE POLICY meeting_audio_segment_jobs_read_own
  ON public.meeting_audio_segment_jobs
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON public.meeting_audio_segment_jobs FROM anon, authenticated;
GRANT SELECT ON public.meeting_audio_segment_jobs TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_meeting_audio_segment(
  p_meeting_id uuid,
  p_segment_index integer,
  p_audio_sha256 text,
  p_verified_duration_seconds numeric,
  p_units integer,
  p_attempt_token uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  v_job public.meeting_audio_segment_jobs%ROWTYPE;
  v_now timestamptz := now();
  v_hash text := lower(COALESCE(p_audio_sha256, ''));
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_segment_index IS NULL OR p_segment_index < 0 OR p_segment_index > 100000 THEN
    RAISE EXCEPTION 'Invalid segment index' USING ERRCODE = '22023';
  END IF;
  IF v_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Invalid audio digest' USING ERRCODE = '22023';
  END IF;
  IF p_verified_duration_seconds IS NULL
    OR p_verified_duration_seconds <= 0
    OR p_verified_duration_seconds > 90
    OR p_units IS NULL
    OR p_units <= 0
  THEN
    RAISE EXCEPTION 'Invalid verified audio usage' USING ERRCODE = '22023';
  END IF;
  IF p_attempt_token IS NULL THEN
    RAISE EXCEPTION 'Attempt token is required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM public.meeting_sessions AS meeting
    WHERE meeting.id = p_meeting_id
      AND meeting.user_id = caller_id
      AND meeting.deleted_at IS NULL
      AND meeting.status IN ('recording'::meeting_status, 'processing'::meeting_status)
  ) THEN
    RAISE EXCEPTION 'Meeting is not accepting audio' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    caller_id::text || ':' || p_meeting_id::text || ':' || p_segment_index::text,
    0
  ));

  SELECT *
  INTO v_job
  FROM public.meeting_audio_segment_jobs AS job
  WHERE job.user_id = caller_id
    AND job.meeting_id = p_meeting_id
    AND job.segment_index = p_segment_index
  FOR UPDATE;

  IF v_job.id IS NOT NULL
    AND (v_job.audio_sha256 <> v_hash OR v_job.units <> p_units)
  THEN
    RETURN jsonb_build_object(
      'outcome', 'conflict',
      'jobId', v_job.id,
      'status', v_job.status,
      'idempotent', false
    );
  END IF;

  IF v_job.id IS NOT NULL AND v_job.status = 'succeeded' THEN
    RETURN jsonb_build_object(
      'outcome', 'succeeded',
      'jobId', v_job.id,
      'status', v_job.status,
      'reservationId', v_job.usage_reservation_id,
      'transcript', v_job.transcript_text,
      'transcribeCode', v_job.transcribe_code,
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
      'status', v_job.status,
      'reservationId', v_job.usage_reservation_id,
      'retryAfterSeconds', greatest(1, ceil(extract(epoch FROM (v_job.lease_expires_at - v_now)))::integer),
      'idempotent', true
    );
  END IF;

  IF v_job.id IS NULL THEN
    INSERT INTO public.meeting_audio_segment_jobs (
      user_id,
      meeting_id,
      segment_index,
      audio_sha256,
      verified_duration_seconds,
      units,
      status,
      attempt_token,
      lease_expires_at
    ) VALUES (
      caller_id,
      p_meeting_id,
      p_segment_index,
      v_hash,
      p_verified_duration_seconds,
      p_units,
      'processing',
      p_attempt_token,
      v_now + interval '15 minutes'
    )
    RETURNING * INTO v_job;
  ELSE
    UPDATE public.meeting_audio_segment_jobs
    SET
      status = 'processing',
      attempt_token = p_attempt_token,
      lease_expires_at = v_now + interval '15 minutes',
      verified_duration_seconds = p_verified_duration_seconds,
      attempt_count = attempt_count + 1,
      transcript_text = NULL,
      transcribe_code = NULL,
      failure_reason = NULL,
      completed_at = NULL,
      updated_at = v_now
    WHERE id = v_job.id
    RETURNING * INTO v_job;
  END IF;

  RETURN jsonb_build_object(
    'outcome', 'claimed',
    'jobId', v_job.id,
    'status', v_job.status,
    'reservationId', v_job.usage_reservation_id,
    'leaseExpiresAt', v_job.lease_expires_at,
    'attemptCount', v_job.attempt_count,
    'idempotent', v_job.attempt_count > 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_meeting_audio_segment(uuid, integer, text, numeric, integer, uuid)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_meeting_audio_segment(uuid, integer, text, numeric, integer, uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.attach_meeting_audio_segment_reservation(
  p_job_id uuid,
  p_attempt_token uuid,
  p_reservation_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  v_job public.meeting_audio_segment_jobs%ROWTYPE;
  v_reservation public.feature_usage_reservations%ROWTYPE;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_audio_segment_jobs
  WHERE id = p_job_id
    AND user_id = caller_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
  THEN
    RETURN jsonb_build_object('attached', false, 'stale', true);
  END IF;

  SELECT *
  INTO v_reservation
  FROM public.feature_usage_reservations
  WHERE id = p_reservation_id
    AND user_id = caller_id
    AND feature = 'meetings_transcription'::feature_key
    AND status = 'active'
    AND units = v_job.units
    AND week_start = date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
  FOR UPDATE;

  IF v_reservation.id IS NULL
    OR v_reservation.idempotency_key <> ('meeting-audio:' || v_job.meeting_id::text || ':' || v_job.segment_index::text)
    OR (v_job.usage_reservation_id IS NOT NULL AND v_job.usage_reservation_id <> v_reservation.id)
  THEN
    RETURN jsonb_build_object('attached', false, 'stale', false);
  END IF;

  UPDATE public.meeting_audio_segment_jobs
  SET usage_reservation_id = v_reservation.id, updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object(
    'attached', true,
    'stale', false,
    'jobId', v_job.id,
    'reservationId', v_reservation.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.attach_meeting_audio_segment_reservation(uuid, uuid, uuid)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.attach_meeting_audio_segment_reservation(uuid, uuid, uuid)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_meeting_audio_segment(
  p_job_id uuid,
  p_attempt_token uuid,
  p_transcript_text text,
  p_transcribe_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_id uuid := auth.uid();
  v_job public.meeting_audio_segment_jobs%ROWTYPE;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_transcript_text IS NOT NULL AND char_length(p_transcript_text) > 2000000 THEN
    RAISE EXCEPTION 'Transcript is too large' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_audio_segment_jobs
  WHERE id = p_job_id
    AND user_id = caller_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
    OR v_job.usage_reservation_id IS NULL
  THEN
    RETURN jsonb_build_object('completed', false, 'stale', true);
  END IF;

  UPDATE public.meeting_audio_segment_jobs
  SET
    status = 'succeeded',
    attempt_token = NULL,
    lease_expires_at = NULL,
    transcript_text = NULLIF(btrim(COALESCE(p_transcript_text, '')), ''),
    transcribe_code = NULLIF(left(COALESCE(p_transcribe_code, ''), 200), ''),
    failure_reason = NULL,
    completed_at = now(),
    updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object('completed', true, 'stale', false, 'jobId', v_job.id);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_meeting_audio_segment(uuid, uuid, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_meeting_audio_segment(uuid, uuid, text, text)
  TO authenticated;

-- Failure settlement and quota release must be one service-role transaction.
-- The attempt token is checked while the job row is locked, so a stale request
-- can neither refund a successor's reservation nor overwrite its result.
CREATE OR REPLACE FUNCTION public.settle_meeting_audio_segment_without_usage_for_user(
  p_user_id uuid,
  p_job_id uuid,
  p_attempt_token uuid,
  p_reservation_id uuid,
  p_terminal_status text,
  p_reason text,
  p_transcribe_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_job public.meeting_audio_segment_jobs%ROWTYPE;
  v_reservation_id uuid;
  v_refund jsonb := NULL;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required' USING ERRCODE = '42501';
  END IF;
  IF p_terminal_status NOT IN ('succeeded', 'failed') THEN
    RAISE EXCEPTION 'Invalid terminal status' USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_job
  FROM public.meeting_audio_segment_jobs
  WHERE id = p_job_id
    AND user_id = p_user_id
  FOR UPDATE;

  IF v_job.id IS NULL
    OR v_job.status <> 'processing'
    OR v_job.attempt_token IS DISTINCT FROM p_attempt_token
  THEN
    RETURN jsonb_build_object('settled', false, 'stale', true, 'refunded', false);
  END IF;

  IF v_job.usage_reservation_id IS NOT NULL
    AND p_reservation_id IS NOT NULL
    AND v_job.usage_reservation_id <> p_reservation_id
  THEN
    RAISE EXCEPTION 'Reservation does not match the active audio claim' USING ERRCODE = '22023';
  END IF;

  v_reservation_id := COALESCE(v_job.usage_reservation_id, p_reservation_id);
  IF v_reservation_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.feature_usage_reservations AS reservation
      WHERE reservation.id = v_reservation_id
        AND reservation.user_id = p_user_id
        AND reservation.feature = 'meetings_transcription'::feature_key
        AND reservation.units = v_job.units
        AND reservation.idempotency_key = 'meeting-audio:' || v_job.meeting_id::text || ':' || v_job.segment_index::text
    ) THEN
      RAISE EXCEPTION 'Invalid audio usage reservation' USING ERRCODE = '22023';
    END IF;

    v_refund := public.refund_weekly_feature_usage_for_user(
      p_user_id,
      v_reservation_id,
      left(COALESCE(p_reason, 'audio_segment_not_completed'), 500)
    );
  END IF;

  UPDATE public.meeting_audio_segment_jobs
  SET
    usage_reservation_id = COALESCE(usage_reservation_id, v_reservation_id),
    status = p_terminal_status,
    attempt_token = NULL,
    lease_expires_at = NULL,
    transcript_text = NULL,
    transcribe_code = NULLIF(left(COALESCE(p_transcribe_code, ''), 200), ''),
    failure_reason = NULLIF(left(COALESCE(p_reason, ''), 500), ''),
    completed_at = now(),
    updated_at = now()
  WHERE id = v_job.id;

  RETURN jsonb_build_object(
    'settled', true,
    'stale', false,
    'refunded', COALESCE((v_refund ->> 'released')::boolean, false),
    'jobId', v_job.id,
    'status', p_terminal_status,
    'reservationId', v_reservation_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.settle_meeting_audio_segment_without_usage_for_user(uuid, uuid, uuid, uuid, text, text, text)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.settle_meeting_audio_segment_without_usage_for_user(uuid, uuid, uuid, uuid, text, text, text)
  TO service_role;
