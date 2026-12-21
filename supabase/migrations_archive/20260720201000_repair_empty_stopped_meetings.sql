-- One-time repair for browser recording sessions that were stopped before any
-- transcript segment reached the server. These sessions can otherwise remain
-- visually stuck in `processing` forever. Active recordings and sessions with
-- any durable transcript content are intentionally excluded.

UPDATE public.meeting_sessions AS meeting
SET status = 'failed',
    transcript_status = 'failed',
    summary_status = 'failed',
    recommendations_status = 'failed',
    metadata = coalesce(meeting.metadata, '{}'::jsonb) || jsonb_build_object(
      'terminal_reason', 'empty_transcript_repaired_20260720'
    ),
    updated_at = now()
WHERE meeting.source = 'manual'
  AND meeting.status IN ('recording', 'processing')
  AND meeting.stopped_at IS NOT NULL
  AND meeting.stopped_at < now() - interval '30 minutes'
  AND NOT EXISTS (
    SELECT 1
    FROM public.meeting_transcript_segments AS segment
    WHERE segment.meeting_id = meeting.id
  );
