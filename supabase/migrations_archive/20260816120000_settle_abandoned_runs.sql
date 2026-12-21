/*
  # Settle the runs that nothing was ever going to finish

  Five months of meeting sessions and workflows accumulated on non-terminal
  statuses because the process that would have advanced them died: a recording
  tab closed, a stop route interrupted between its two writes, a step dispatcher
  that stopped existing. Nothing revisits those rows, so each one renders in the
  UI as permanently in progress — 33 sessions, the oldest from March, and 5
  workflows.

  This clears the backlog. The recurrence is handled in code, by the daily sweep
  at /api/cron/reconcile-stale (lib/maintenance/reconcileStaleRuns.ts); the
  settlement rules below are the same ones that sweep applies, and are stated in
  full in lib/meetings/staleSessions.ts and lib/workflows/staleWorkflows.ts.

  Rules, and why:

  - A transcript that reached a terminal value while the session did not simply
    means the stop route died between the two writes. The transcript is the real
    information; the session status is derived from it.
  - A session with transcript segments completes with `ready`. Speech was
    captured and written, and only the finalising step never ran — the user
    should be able to read it. 81 segments across 7 sessions are recovered this
    way rather than being marked failed.
  - A session with no segments fails. Deliberately not `empty`: `empty` means the
    pipeline ran and found no speech, which is a different claim from a recording
    that was abandoned before anything transcribed it.
  - Summary and recommendations follow the transcript, because a dependent stage
    left `pending` is exactly what makes the UI spin forever.

  Workflows in `awaiting_confirmation` or `awaiting_conflict_resolution` are
  untouched at any age. Those are held open for the user on purpose; failing one
  would silently discard a decision they have not made yet.
*/

UPDATE public.meeting_sessions m
   SET status = CASE
         WHEN m.transcript_status IN ('ready', 'empty') THEN 'completed'
         WHEN m.transcript_status = 'failed' THEN 'failed'
         WHEN EXISTS (SELECT 1 FROM public.meeting_transcript_segments t WHERE t.meeting_id = m.id) THEN 'completed'
         ELSE 'failed'
       END::meeting_status,
       transcript_status = CASE
         WHEN m.transcript_status IN ('ready', 'failed', 'empty') THEN m.transcript_status
         WHEN EXISTS (SELECT 1 FROM public.meeting_transcript_segments t WHERE t.meeting_id = m.id) THEN 'ready'
         ELSE 'failed'
       END,
       summary_status = CASE
         WHEN m.summary_status IN ('ready', 'failed', 'empty') THEN m.summary_status
         WHEN m.transcript_status = 'empty' THEN 'empty'
         ELSE 'failed'
       END,
       recommendations_status = CASE
         WHEN m.recommendations_status IN ('ready', 'failed', 'empty') THEN m.recommendations_status
         WHEN m.transcript_status = 'empty' THEN 'empty'
         ELSE 'failed'
       END,
       stopped_at = COALESCE(m.stopped_at, now()),
       updated_at = now()
 WHERE m.status IN ('scheduled', 'recording', 'processing')
   -- Six hours, not minutes: a long recording legitimately holds `recording`
   -- for hours, and settling a live one would destroy work in progress.
   AND GREATEST(m.updated_at, m.created_at) < now() - interval '6 hours';

/*
  Steps first: once the workflow is `failed` the step rows are the only place
  left carrying an explanation, and `workflows` has no error column.
*/
UPDATE public.workflow_steps s
   SET status = 'failed',
       error = CASE
         WHEN w.status = 'planning' THEN 'Workflow was abandoned before its plan was dispatched.'
         ELSE 'Workflow was abandoned mid-run; no dispatcher remained to finish it.'
       END
  FROM public.workflows w
 WHERE s.workflow_id = w.id
   AND s.status IN ('pending', 'running')
   AND w.status IN ('planning', 'running')
   AND GREATEST(w.updated_at, w.created_at) < now() - interval '1 hour';

UPDATE public.workflows w
   SET status = 'failed',
       updated_at = now()
 WHERE w.status IN ('planning', 'running')
   AND GREATEST(w.updated_at, w.created_at) < now() - interval '1 hour';
