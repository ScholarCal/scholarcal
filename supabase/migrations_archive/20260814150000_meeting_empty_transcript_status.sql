/*
  # "Nothing was said" is not a failure

  A 30-second recording on 2026-08-14 came back with no speech. The audio
  segment job settled `succeeded` and correctly classified the outcome as benign
  (TRANSCRIBE_EMPTY_RESULT), but the only terminal states available to the
  session were `ready` and `failed`. With no transcript rows written, the stop
  route settled on `failed` and cascaded it to the summary and recommendations.

  The user saw "failed" next to a Reprocess button that could only ever produce
  the same empty result, because the microphone had captured no speech. The
  recording did not break; there was nothing in it.

  Adding `empty` lets the pipeline say that. It is terminal like `ready` and
  `failed`, so nothing waits on it, but it is not an error and the UI can
  explain what actually happened and what to check instead of offering a retry
  that cannot help.
*/

ALTER TABLE public.meeting_sessions
  DROP CONSTRAINT IF EXISTS meeting_sessions_transcript_status_check;
ALTER TABLE public.meeting_sessions
  ADD CONSTRAINT meeting_sessions_transcript_status_check
  CHECK (transcript_status = ANY (ARRAY['pending', 'processing', 'ready', 'failed', 'empty']));

ALTER TABLE public.meeting_sessions
  DROP CONSTRAINT IF EXISTS meeting_sessions_summary_status_check;
ALTER TABLE public.meeting_sessions
  ADD CONSTRAINT meeting_sessions_summary_status_check
  CHECK (summary_status = ANY (ARRAY['pending', 'processing', 'ready', 'failed', 'empty']));

ALTER TABLE public.meeting_sessions
  DROP CONSTRAINT IF EXISTS meeting_sessions_recommendations_status_check;
ALTER TABLE public.meeting_sessions
  ADD CONSTRAINT meeting_sessions_recommendations_status_check
  CHECK (recommendations_status = ANY (ARRAY['pending', 'processing', 'ready', 'failed', 'empty']));

/*
  Reclassify the sessions this already mislabelled: a session marked failed whose
  audio segments all settled successfully had no speech, not a fault. Scoped to
  exactly that shape so a genuine transcription failure keeps its status.
*/
UPDATE public.meeting_sessions m
   SET status = 'completed',
       transcript_status = 'empty',
       summary_status = CASE WHEN summary_status = 'failed' THEN 'empty' ELSE summary_status END,
       recommendations_status = CASE WHEN recommendations_status = 'failed' THEN 'empty' ELSE recommendations_status END
 WHERE m.transcript_status = 'failed'
   AND EXISTS (
     SELECT 1 FROM public.meeting_audio_segment_jobs j
      WHERE j.meeting_id = m.id AND j.status = 'succeeded'
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.meeting_audio_segment_jobs j
      WHERE j.meeting_id = m.id AND j.status <> 'succeeded'
   )
   AND NOT EXISTS (
     SELECT 1 FROM public.meeting_transcript_segments t
      WHERE t.meeting_id = m.id
   );
