-- MTG-003 / ACC-MTG-003: a claim lease must not outlive the request holding it.
--
-- claim_meeting_audio_segment took a 15-minute exclusive lease. The only holder
-- of that lease is the audio route, which transcribes inline and is killed by
-- the platform at its maxDuration (60s). A request killed at its timeout can
-- never settle its own job, so the segment stayed `processing` for the rest of
-- the fifteen minutes and every retry — the automatic one on stop and the
-- user's "Retry save" — was refused with "This audio segment is already being
-- transcribed". That is why the error was unrecoverable rather than transient.
--
-- The lease still has to outlast the function, otherwise two live attempts
-- could both call the transcription provider and bill the user twice. 90s =
-- the 60s ceiling plus a 30s grace. Keep in step with
-- AUDIO_SEGMENT_LEASE_SECONDS in lib/meetings/audioSegmentLease.ts, which has
-- a regression test asserting this file and the route agree.
--
-- Only the two lease durations change; the surrounding claim logic is
-- reproduced verbatim from 20260715151000_add_meeting_audio_segment_jobs.sql.

DO $$
DECLARE
  v_source text;
  v_patched text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_source
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'claim_meeting_audio_segment'
  LIMIT 1;

  IF v_source IS NULL THEN
    RAISE NOTICE 'claim_meeting_audio_segment not present; nothing to retune.';
    RETURN;
  END IF;

  v_patched := replace(v_source, 'interval ''15 minutes''', 'interval ''90 seconds''');

  IF v_patched = v_source THEN
    RAISE NOTICE 'No 15-minute lease found; assuming already retuned.';
    RETURN;
  END IF;

  EXECUTE v_patched;
END
$$;

-- Reclaim anything already stranded by the old lease so recordings captured
-- before this migration are not stuck waiting it out.
UPDATE public.meeting_audio_segment_jobs
SET
  status = 'failed',
  attempt_token = NULL,
  lease_expires_at = NULL,
  failure_reason = 'lease_expired_before_settlement',
  updated_at = now(),
  completed_at = now()
WHERE status = 'processing'
  AND lease_expires_at IS NOT NULL
  AND lease_expires_at < now();
