# Background worker cadence

Non-normative operating notes for PERF-009.

## pg_cron jobs (production)

| Job | Schedule | Invokes | Gated |
|---|---|---|---|
| `reminders-dispatch` (2) | every minute | edge function `reminders-dispatch` | No - each run writes the scheduler heartbeat that `notification_scheduler_health()` requires within 3 minutes, and `configure_notification_scheduler()` re-creates the job. |
| `sync-calendar-subscriptions` (3) | every 30 min | `/api/cron/sync-subscriptions` | No - does useful work every run. |
| `poll-a2a-outbound` (4) | every minute | `/api/a2a/poll` | Yes - only when an A2A task is due (`next_poll_at <= now()`), plus every 15 min. |
| `workflow-dispatch-processor` (6) | every minute | `/api/assistant/workflow/process` | Yes - only when a queued/retry job is due or a running lease expired > 90 s ago, plus every 15 min. |

The gate is added by `supabase/migrations/20261118120000_gate_idle_worker_cron_jobs.sql`
(rollback SQL is in its header). If a route's claim predicate changes, update the
gate and `lib/workflows/workerCronGateMigration.test.ts` in the same change.

## YouTube worker claim (GCP Cloud Scheduler)

`/api/internal/youtube-worker/claim` is polled by a Cloud Scheduler job outside this
repository (~8.6k calls/week, every minute). An idle claim is already a single
indexed `claim_youtube_summary_item` RPC returning `{ "item": null }`.

Recommended change (manual, in GCP):

    gcloud scheduler jobs update http <job-name> --location=<region> --schedule="*/5 * * * *"

This cuts idle calls about 5x. The trade-off is up to 5 minutes extra pickup
latency for a newly queued video; if that is too slow, keep 1-minute polling
only during working hours (for example `*/5 * * * *` overnight, `* 8-23 * * *`
during the day, as two jobs), or have the enqueue path ping the worker.
