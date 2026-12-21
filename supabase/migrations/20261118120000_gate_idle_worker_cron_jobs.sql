-- PERF-009: stop invoking idle background workers every minute.
--
-- pg_cron jobs `poll-a2a-outbound` and `workflow-dispatch-processor` POST to
-- Vercel routes every minute (~8.6k invocations/week each), almost always to
-- find nothing due. This migration keeps each job's schedule, URL, headers
-- (same vault lookups) and body exactly as deployed, and appends a WHERE
-- clause so `net.http_post` only fires when:
--
--   * due work exists — the same predicate the route's claim query uses:
--       a2a:      lib/a2a/outbound.ts pollOutboundA2ATasks
--                 status IN ('submitted','working','input-required') AND next_poll_at <= now()
--       workflow: lib/workflows/dispatchQueue.ts claimWorkflowDispatchJobs
--                 (status IN ('queued','retry') AND next_attempt_at <= now())
--                 OR (status = 'running' AND lease_expires_at < now() - 90 s)  -- stuck-lease recovery
--   * or it is a 15-minute boundary — an unconditional recovery sweep, so a
--     predicate drift or clock skew can never strand work.
--
-- `reminders-dispatch` is deliberately NOT gated: its edge function writes the
-- scheduler heartbeat that notification_scheduler_health() requires within 3
-- minutes, its claim RPC also expires/cancels/recovers leases, and
-- public.configure_notification_scheduler() unschedules and re-creates that job.
--
-- Idempotent: commands are rewritten from the live text, only once (marker
-- comment), and only when the job exists. Guarded for databases without
-- pg_cron or without the queue tables.
--
-- Rollback (per job): strip everything from the marker onward and re-append ';', e.g.
--   SELECT cron.alter_job(jobid, command := regexp_replace(command, '\s*/\* scholarcal:due-work-gate.*$', ';', 's'))
--   FROM cron.job WHERE jobname IN ('poll-a2a-outbound', 'workflow-dispatch-processor');

DO $migration$
DECLARE
  v_job record;
  v_gate text;
BEGIN
  IF to_regnamespace('cron') IS NULL OR to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron is not installed; worker cron gating skipped';
    RETURN;
  END IF;

  FOR v_job IN
    SELECT jobid, jobname, command
    FROM cron.job
    WHERE jobname IN ('poll-a2a-outbound', 'workflow-dispatch-processor')
  LOOP
    IF position('scholarcal:due-work-gate' IN v_job.command) > 0 THEN
      CONTINUE; -- already gated
    END IF;
    IF v_job.command !~* '^\s*SELECT\s+net\.http_post\s*\(' THEN
      RAISE NOTICE 'cron job % has an unexpected command shape; left unchanged', v_job.jobname;
      CONTINUE;
    END IF;

    IF v_job.jobname = 'poll-a2a-outbound' THEN
      IF to_regclass('public.a2a_outbound_tasks') IS NULL THEN
        RAISE NOTICE 'public.a2a_outbound_tasks missing; % left unchanged', v_job.jobname;
        CONTINUE;
      END IF;
      v_gate := $gate$
      /* scholarcal:due-work-gate v1 (PERF-009) */
      WHERE EXISTS (
        SELECT 1 FROM public.a2a_outbound_tasks
        WHERE status IN ('submitted', 'working', 'input-required')
          AND next_poll_at <= now()
      )
      OR date_part('minute', now())::int % 15 = 0;
      $gate$;
    ELSE
      IF to_regclass('public.workflow_dispatch_jobs') IS NULL THEN
        RAISE NOTICE 'public.workflow_dispatch_jobs missing; % left unchanged', v_job.jobname;
        CONTINUE;
      END IF;
      v_gate := $gate$
      /* scholarcal:due-work-gate v1 (PERF-009) */
      WHERE EXISTS (
        SELECT 1 FROM public.workflow_dispatch_jobs
        WHERE (status IN ('queued', 'retry') AND next_attempt_at <= now())
           OR (status = 'running' AND lease_expires_at < now() - interval '90 seconds')
      )
      OR date_part('minute', now())::int % 15 = 0;
      $gate$;
    END IF;

    PERFORM cron.alter_job(
      job_id := v_job.jobid,
      command := regexp_replace(v_job.command, ';\s*$', '') || v_gate
    );
    RAISE NOTICE 'cron job % (%) now fires only when work is due', v_job.jobname, v_job.jobid;
  END LOOP;
END;
$migration$;
