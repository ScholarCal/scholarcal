# Calendar Reliability Deployment Runbook

**Status:** deployment procedure for the 2026-07-15 reliability slice

**Scope:** calendar commands and provider replicas, contacts, reminders/notifications, and registered-user invitations

**Safety:** this document does not authorize or perform a production migration. Take a verified backup, rehearse against a production-shaped staging project, and require an explicit production change approval before `supabase db push` without `--dry-run`.

The release is an expand-and-roll-forward deployment. The database remains the source of truth if a provider or worker is unavailable; do not drop new tables or discard queued work during an application rollback.

## 1. Audited artifacts and release gates

Apply migrations only through the Supabase migration ledger and in filename order:

| Order | Artifact | Important dependency or effect |
|---:|---|---|
| 1 | `20260715160000_calendar_command_reliability.sql` | Requires the existing `user_events` and `external_calendars` tables. Adds command receipts, provider replicas, retry operations, event versions, and service-role-only provider-operation claims. |
| 2 | `20260715163000_create_contact_connections.sql` | Requires `contacts`, `claw_agent_identities`, and `claw_agent_pairs`. Adds bilateral contact requests/connections and narrow authenticated transition functions. |
| 3 | `20260715164000_harden_reminder_delivery.sql` | Requires migration 1600 plus the existing notification foundation. Rewrites legacy reminder columns to `jsonb`, hardens the queue, adds atomic worker functions, retires `send-sms-reminders`, and may register `reminders-dispatch`. |
| 4 | `20260715165000_calendar_invitations.sql` | Requires migrations 1600 and 1630, `claw_agent_pairs`, and `agent_booking_negotiations`. Adds fixed/flexible invitation state and a negotiation-job queue. |
| 5 | `20260715166000_schedule_provider_operation_dispatch.sql` | Requires migration 1600. Adds provider scheduler heartbeats/health and may register the one-minute `calendar-provider-operations-dispatch` job. Scheduler activation requires the compatible provider-dispatch API and one complete credential pair. |
| 6 | `20260715167000_harden_external_calendar_preferences.sql` | Requires migration 1600. Normalizes invalid settings, atomically serializes one write default per user/provider, and prevents disabled/inactive calendars from remaining scheduling targets. |

The following are production release gates, not optional warnings:

1. **Reminder function before scheduler:** deploy `supabase/functions/reminders-dispatch` before migration 1640 can enable its cron. First disable any existing `reminders-dispatch`, legacy `send-sms-reminders`, or external reminder schedule so the new function is not invoked against the old schema.
2. **Reminder scheduler configuration:** `pg_cron`, `pg_net`, one complete same-backend credential pair (Vault preferred; the approved GUC fallback is supported), the Edge Function, and a recent `edge-reminders-dispatch` heartbeat are required. `/api/reminders/health` must return HTTP 200.
3. **Provider retry scheduler:** migration 1660, `pg_cron`, `pg_net`, one complete same-backend credential pair (Vault preferred; the approved GUC fallback is supported), and a recent `api-calendar-provider-dispatch` heartbeat are required. `/api/calendar-operations/health` must return HTTP 200. Before the compatible web application is live, neither the provider Vault pair nor the provider GUC pair may be complete; otherwise migration 1660 may immediately schedule calls into an older deployment.
4. **Invitation negotiation consumer:** fixed invitations can create an acknowledged recipient copy when the slot is free. Flexible invitations and fixed-slot conflicts correctly enter `calendar_invitation_negotiation_jobs`, but no consumer for that queue is currently present. Keep those flows visibly `negotiation_pending` or disabled until a worker is deployed; do not market them as completed negotiation.
5. **OAuth trust configuration:** code cannot remove Google's “unverified app” warning or change the consent-screen owner. ScholarCal branding and Google verification are external release blockers. Microsoft tenant/publisher configuration must also be completed.
6. **Calendar preference normalization:** review calendars that migration 1670 changes because sync was disabled, an integration was inactive/unsupported, a destination was read-only, or duplicate same-provider defaults existed. The migration takes write-conflicting locks on `calendar_integrations` and `external_calendars`; pause calendar discovery/sync and Settings writes for its maintenance window. Newly discovered calendars are sync-only; availability/default writes require selection. Expired/revoked or moved connections lose their choices and require deliberate reselection after reconnection.
7. **Production-shaped rehearsal:** the reminder migration can rewrite `user_events` and scan `notification_queue`. Rehearse it with production-sized row counts and inspect `reminder_migration_diagnostics` before production approval.

## 2. Required configuration

### Web application and provider worker

Set these in the server deployment environment; never expose them to browser bundles or logs:

| Purpose | Variables |
|---|---|
| Supabase service access | `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| Internal endpoint authentication | `INTERNAL_API_KEY`, `CRON_SECRET` (independent high-entropy values) |
| Google writes and token refresh | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEXT_PUBLIC_APP_URL` |
| Microsoft writes and token refresh | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` |
| Internal agent identity | explicit production values for `CLAW_REGISTRY_HOST`, `CLAW_REGISTRY_ISSUER`, and `CLAW_REGISTRY_KID`; full external A2A also requires `CLAW_REGISTRY_PRIVATE_JWK` |

`NEXT_PUBLIC_APP_URL` must be the canonical HTTPS origin because the Google callback is constructed from it. The Microsoft callback is constructed from the externally forwarded origin, so the proxy must preserve trusted `x-forwarded-host` and `x-forwarded-proto` values.

### Reminder Edge Function

Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to the function. Configure only the channels being released:

| Channel | Secrets |
|---|---|
| In-app | no provider credential |
| Browser push | `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_VAPID_SUBJECT` (legacy `VAPID_*` aliases are accepted) |
| Apple push | `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY`, `APNS_BUNDLE_ID`, `APNS_ENVIRONMENT` |
| Firebase push | `FCM_SERVICE_ACCOUNT_JSON`, or `FCM_PROJECT_ID` + `FCM_CLIENT_EMAIL` + `FCM_PRIVATE_KEY` |
| Email, if deliberately enabled | `RESEND_API_KEY`, `REMINDER_FROM_EMAIL` |
| SMS, if deliberately enabled | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` |

The reliability MVP specifies in-app plus push. Do not enqueue email or SMS reminder rules merely because experimental adapters exist; missing credentials produce terminal delivery failures.

Use an untracked, access-controlled env file instead of putting secrets on a shell command line:

```bash
npx supabase secrets set \
  --project-ref "$SUPABASE_PROJECT_REF" \
  --env-file /secure/path/reminders-edge.env

npx supabase functions deploy reminders-dispatch \
  --project-ref "$SUPABASE_PROJECT_REF"
```

Keep the default Supabase JWT verification enabled. The database cron calls the function with the service-role bearer token, and the function also performs its own service-role check.

### Database Vault and extensions

Enable `pg_cron` and `pg_net`. Vault is strongly preferred over database GUCs. In the Supabase Database Vault UI, create or update these exact secret names at the indicated rollout phase:

| Scheduler | Vault name | Value |
|---|---|---|
| Reminders | `supabase_functions_url` | `https://<project-ref>.supabase.co/functions/v1` (no trailing slash) |
| Reminders | `service_role_key` | the project's service-role key |
| Provider operations | `scholarcal_app_url` | the canonical app origin, such as `https://scholarcal.com` (no path; trailing slash is tolerated) |
| Provider operations | `scholarcal_internal_api_key` | exactly the same high-entropy value as the web app's `INTERNAL_API_KEY` |

Do not paste either key into a committed SQL file, ticket, or deployment log. The GUC pairs `app.supabase_functions_url` + `app.service_role_key` and `app.scholarcal_app_url` + `app.internal_api_key` remain supported only as approved fallbacks. Each scheduler MUST resolve both values from the same backend; do not combine one Vault value with one GUC value. Keep both provider-operation credential pairs incomplete until after the database expansion and compatible web application deployment; then configure exactly one complete pair and invoke its configure function.

## 3. Preflight

1. Confirm point-in-time recovery or take a restorable database backup. Record the application and Edge Function versions and export the current cron definitions.
2. Stop all reminder dispatch schedules before deploying the new function. Unschedule `calendar-provider-operations-dispatch`, if it already exists, and verify that neither the provider Vault pair nor provider GUC pair is complete until the new web application is live. Pause calendar discovery/sync jobs and user-facing connected-calendar Settings writes before migration 1670 so its normalization and trigger installation hold a short, bounded lock rather than waiting behind continuous traffic.
3. Link the CLI to the intended staging project and review migration history. Never infer the target from a locally stored connection string.

```bash
npx supabase migration list --linked
npx supabase db push --linked --dry-run
```

The dry run must include the six migrations above in order and must not reveal an unexpected gap in older migrations. In particular, `20260714180000_scope_external_events_uniqueness_to_user.sql` must already be applied; provider import/upsert relies on its user-scoped unique index.

Run this read-only prerequisite check in staging:

```sql
SELECT name, to_regclass(name) IS NOT NULL AS present
FROM unnest(ARRAY[
  'public.user_events',
  'public.external_calendars',
  'public.external_events',
  'public.notification_queue',
  'public.notification_subscriptions',
  'public.contacts',
  'public.claw_agent_identities',
  'public.claw_agent_pairs',
  'public.agent_booking_negotiations'
]) AS required(name);

SELECT extname
FROM pg_extension
WHERE extname IN ('pg_cron', 'pg_net', 'supabase_vault')
ORDER BY extname;

SELECT indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname = 'external_events_user_provider_calendar_event_uidx';

SELECT
  count(*) AS event_rows,
  pg_size_pretty(pg_total_relation_size('public.user_events')) AS event_table_size
FROM public.user_events;

SELECT
  count(*) AS queue_rows,
  pg_size_pretty(pg_total_relation_size('public.notification_queue')) AS queue_table_size
FROM public.notification_queue;

SELECT column_name, data_type, udt_name
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'user_events'
  AND column_name IN ('reminder_schedule', 'reminded_at')
ORDER BY column_name;
```

All prerequisite relations and the external-event unique index must be present. `supabase_vault` is optional only if the approved GUC fallback is used. Size the maintenance window for the `user_events` type conversion rather than assuming it is metadata-only.

## 4. Staging rollout sequence

1. **Quiesce workers and calendar settings.** Unschedule existing reminder jobs and `calendar-provider-operations-dispatch`, if present. Pause Google/Microsoft/Canvas/Apple calendar discovery or sync writers and connected-calendar Settings writes until migration 1670 commits. Keep other user-facing writes paused if the staging exercise is also a load rehearsal.
2. **Deploy secrets and the reminder Edge Function.** Do not invoke it with an authorized request yet.
3. **Apply migrations through the ledger.** Ensure neither provider credential source is complete: Vault must not contain both `scholarcal_app_url` and `scholarcal_internal_api_key`, and the database must not resolve both `app.scholarcal_app_url` and `app.internal_api_key`. Then apply the reviewed migrations. The production-changing form is `npx supabase db push --linked`; use it only under the approved change procedure. Do not manually paste individual migration bodies or reorder them.
4. **Inspect the migration.** Verify functions, constraints, RLS, diagnostics, cron state, and that the legacy SMS cron is absent.
5. **Deploy the web application.** The new routes expect the new tables and RPCs, so application deployment follows the database expansion.
6. **Configure/reconfigure reminder cron.** Once one complete approved credential pair exists, run `SELECT public.configure_notification_scheduler();` as the database administrator. It must return `true` and register exactly one one-minute `reminders-dispatch` job.
7. **Configure provider-operation cron.** After the compatible web application and provider credentials are live, configure the preferred Vault pair (or the explicitly approved complete GUC pair) and run `SELECT public.configure_provider_operation_scheduler();`. It must return `true` and register exactly one one-minute `calendar-provider-operations-dispatch` job. Do not add a second external scheduler for the same endpoint.
8. **Run canaries and observe at least two scheduler intervals.** Only then resume general writes.

Post-migration SQL checks:

```sql
SELECT proname
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN (
    'claim_event_command',
    'claim_event_provider_operations',
    'queue_contact_connection_request',
    'accept_contact_connection_request',
    'sync_event_notification_jobs',
    'claim_notification_jobs',
    'notification_scheduler_health',
    'heartbeat_provider_operation_scheduler',
    'provider_operation_scheduler_health',
    'configure_provider_operation_scheduler',
    'create_calendar_event_invitation',
    'accept_calendar_event_invitation',
    'serialize_calendar_preference_writes',
    'enforce_external_calendar_preferences',
    'clear_inactive_calendar_preferences'
  )
ORDER BY proname;

SELECT jobname, schedule, active
FROM cron.job
WHERE jobname IN (
  'reminders-dispatch',
  'calendar-provider-operations-dispatch',
  'send-sms-reminders'
);

SELECT reason, count(*)
FROM public.reminder_migration_diagnostics
GROUP BY reason
ORDER BY reason;

SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'user_events'
  AND column_name IN ('reminder_schedule', 'reminded_at')
ORDER BY column_name;

SELECT tgname, tgenabled
FROM pg_trigger
WHERE (tgrelid = 'public.external_calendars'::regclass
       AND tgname IN (
         'external_calendars_preferences_serialize',
         'external_calendars_preferences_guard'
       ))
   OR (tgrelid = 'public.calendar_integrations'::regclass
       AND tgname IN (
         'calendar_integrations_preferences_serialize',
         'calendar_integrations_preferences_guard'
       ))
ORDER BY tgname;
```

Expected results: every listed function exists; exactly one active row exists for each of `reminders-dispatch` and `calendar-provider-operations-dispatch`; no `send-sms-reminders` row exists; both reminder columns are `jsonb`; and all four calendar-preference triggers are enabled. Any diagnostic row requires review against its event before release—the migration preserves the raw legacy value there and substitutes a safe empty object/array rather than guessing.

## 5. Health checks and canaries

Use a canary account, never customer data. Keep secrets in environment variables so they are not printed:

```bash
curl --fail --silent --show-error \
  -H "x-internal-api-key: $INTERNAL_API_KEY" \
  "$APP_ORIGIN/api/reminders/health"

curl --fail --silent --show-error \
  -X POST \
  -H "Authorization: Bearer $CRON_SECRET" \
  -H 'Content-Type: application/json' \
  --data '{"limit":25}' \
  "$APP_ORIGIN/api/calendar-operations/dispatch"

curl --fail --silent --show-error \
  -H "x-internal-api-key: $INTERNAL_API_KEY" \
  "$APP_ORIGIN/api/calendar-operations/health"
```

Reminder health is ready only when it returns HTTP 200 with `healthy: true`, an `edge-reminders-dispatch` heartbeat no older than three minutes, and no growing due backlog. Provider health is ready only when it returns HTTP 200 with `healthy: true`, both provider scheduler secrets detected, an active cron row, an `api-calendar-provider-dispatch` completion no older than three minutes, and no growing due backlog. The manual provider POST above is useful as a canary and records the same heartbeat, but it does not replace the required cron registration. The Next.js `/api/reminders/dispatch` endpoint is a manual/fallback reminder dispatcher; using it alone does not satisfy the Edge heartbeat health contract.

Exercise these end-to-end canaries:

1. Create, update, and cancel one event on a writable Google calendar. Confirm one canonical event, one replica, one external ID, and round-trip import without a duplicate.
2. Repeat on a writable Microsoft calendar, including a bounded recurrence if recurrence is in the release.
3. Create a timed reminder and a timezone-aware 09:00 local reminder. Confirm one job per rule/channel, one delivery attempt, and no delivery after event cancellation or version change.
4. Confirm in-app delivery and browser/native push on a real registered device. Confirm the bundled local sound plays only for a newly received notification while the app is open; history loading must not replay it.
5. Save a registered canary user as a contact, confirm the recipient sees an incoming request, accept it, and verify one active bilateral connection plus two active agent-pair rows.
6. Send and accept a conflict-free fixed invitation. Confirm the acknowledged recipient event copy and cancellation propagation. Confirm a conflicting or flexible invitation remains truthfully `negotiation_pending` until the missing worker gate is resolved.

## 6. Monitoring and alert thresholds

Until dashboards exist, run the following read-only queries from an operations role:

```sql
SELECT status, count(*) AS jobs, min(scheduled_for) AS oldest_scheduled
FROM public.notification_queue
GROUP BY status
ORDER BY status;

SELECT scheduler_id, last_status, last_completed_at, last_error, last_metrics
FROM public.notification_scheduler_heartbeats
ORDER BY updated_at DESC;

SELECT scheduler_id, last_status, last_completed_at, last_error, last_metrics
FROM public.provider_operation_scheduler_heartbeats
ORDER BY updated_at DESC;

SELECT status, count(*) AS operations, min(next_attempt_at) AS oldest_next_attempt,
       max(attempts) AS max_attempts
FROM public.event_provider_operations
GROUP BY status
ORDER BY status;

SELECT state, count(*) AS replicas
FROM public.event_replicas
GROUP BY state
ORDER BY state;

SELECT status, count(*) AS jobs, min(available_at) AS oldest_available
FROM public.calendar_invitation_negotiation_jobs
GROUP BY status
ORDER BY status;
```

Alert immediately on any of the following:

- reminder health is non-200 for more than two scheduler intervals;
- an `edge-reminders-dispatch` completion heartbeat is older than three minutes;
- a due reminder is older than two minutes, any reminder enters `dead_letter`, or failures grow continuously;
- provider-operation health is non-200 for more than two scheduler intervals or its completion heartbeat is older than three minutes;
- a provider operation due for retry is older than five minutes, reaches `failed`, or a replica remains `pending_retry` without a scheduled dispatcher;
- Google/Microsoft sync failures increase, token refresh begins failing, or replica/import reconciliation creates duplicates;
- `reminder_migration_diagnostics` contains unreviewed rows;
- a negotiation job ages while its UI or receipt implies completion.

The provider health response includes cron/secret configuration, heartbeat, due/stale-processing counts, queue states, and pending-replica count. Alert from that endpoint as well as queue-age metrics; a recent heartbeat alone does not prove the backlog is draining.

## 7. OAuth production checklist

### Google

- Configure the OAuth consent screen under the Cloud project that owns `GOOGLE_CLIENT_ID`: application name **ScholarCal**, correct logo/support email, verified `scholarcal.com` domain, homepage, privacy policy, and terms links.
- Register the exact HTTPS callback `https://<canonical-origin>/api/integrations/google/callback`; remove obsolete production callbacks.
- Enable Calendar API and submit the requested `https://www.googleapis.com/auth/calendar` scope and branding for Google verification. Until Google approves it, the warning observed in testing remains; no code change can bypass this safely.
- Keep test-user mode limited to explicit canaries before approval. Reconnect a canary after scope or consent changes and verify an offline refresh token is retained.

### Microsoft

- Configure the app registration's supported account types and exact web callback `https://<canonical-origin>/api/integrations/microsoft/callback`.
- Configure delegated `offline_access`, `User.Read`, `Calendars.ReadWrite`, and `OnlineMeetings.ReadWrite`; some organizations require administrator consent.
- Complete publisher verification and verify the consent display name/domain. Test both consumer Outlook and organizational Microsoft 365 tenants.
- Existing users may need to reconnect after a new scope is introduced. Verify granted scopes from the token response rather than assuming requested scopes were granted.

## 8. Rollback and incident handling

1. **Stop dispatch first:** run `cron.unschedule('calendar-provider-operations-dispatch')` and `cron.unschedule('reminders-dispatch')` before rolling back workers. This prevents mixed worker/schema versions. The unschedule calls should be guarded by an existence check when used in automation.
2. **Roll back application/Edge code, retain data:** pending provider operations, reminders, receipts, connections, and invitations are durable. Prefer a forward fix and resume workers after validation.
3. **Do not run ad hoc down migrations:** migration 1640 changes column types, normalizes legacy values, and retires the old SMS scanner. A strict database rollback requires the verified pre-deploy backup and a coordinated maintenance window, not `DROP TABLE` statements.
4. **Do not re-enable both reminder systems:** if an emergency rollback truly requires `send-sms-reminders`, first prove the new cron is stopped and account for already-sent jobs; otherwise duplicate messages are possible.
5. **Provider outage:** leave canonical events committed, stop or throttle the dispatcher, and keep operations in `retry`. Never delete a canonical event merely because a replica failed.
6. **Credential incident:** stop affected workers, revoke/rotate the provider or service credential, update Vault/deployment secrets, reconnect canaries, and inspect operation/delivery logs before resuming.

Record the incident window, code and migration versions, affected command/operation IDs, backlog counts, and recovery evidence without copying OAuth tokens, event details, or service keys into the incident record.

## 9. Repository validation commands

These checks are non-production and should pass before promotion:

```bash
npx vitest run \
  lib/scheduling/calendarCommandMigration.test.ts \
  lib/contacts/contactConnectionsMigration.test.ts \
  lib/notifications/reminderReliabilityMigration.test.ts \
  lib/invitations/calendarInvitationsMigration.test.ts \
  lib/scheduling/providerOperationSchedulerMigration.test.ts \
  app/api/reminders/dispatch/route.test.ts \
  app/api/reminders/health/route.test.ts \
  app/api/calendar-operations/dispatch/route.test.ts \
  app/api/calendar-operations/health/route.test.ts

npx supabase db lint --local --level warning
npx supabase db push --local --dry-run
```

For a disposable local Supabase stack, `npx supabase db reset` gives the strongest migration-order check, but it destroys the local database. Never run it against a shared or production environment.
