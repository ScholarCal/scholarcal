# Reminders and Notifications Specification

**Parent:** [ScholarCal Platform Master Specification](./MASTER_SPEC.md)  
**Status:** Target, normative

## 1. Delivery contract

ScholarCal is the authority for reminders configured in ScholarCal. A reminder is complete only when its rule and corresponding durable jobs are persisted. Provider-native reminders are optional synchronized metadata and never replace ScholarCal delivery.

The first reliability release supports:

- in-app notifications retained in notification history;
- browser push through a valid web-push subscription;
- native mobile push through a valid platform subscription;
- one bundled sound for a newly delivered in-app notification while the application is open and playback is allowed.

Email and SMS reminder delivery are deferred from this release. Experimental adapters MUST remain disabled unless a later specification adds their consent, entitlement, delivery, and failure requirements.

### Invitation actions

For `NTF-027`, long-press an iPhone push or open the web or iPhone bell. Each Lock Screen action requires unlock and opens the app. The signed-in recipient supplies the authority to respond. Opening a notification alone never answers it.

| Incoming item | Available buttons | Behavior |
| --- | --- | --- |
| Contact request | Accept, Decline | Answer the incoming request by its stored ID. |
| Event invitation | Accept, Decline, Reschedule | Use the invitation response routes. Reschedule opens the recipient's event preview. Only an organizer can start coordination. |
| Organization event assignment | Accept, Decline, Reschedule | Accept sets `in_progress`. Decline sets `declined`. An old notification cannot change an answered or completed assignment. Reschedule opens the event. |
| Meeting proposal or counter | Accept, Decline, Reschedule | Accept the selected offer. An untimed push opens the request on Accept, and the bell disables Accept until a time is available. Decline still works. Reschedule opens a time editor. |
| Contract offer or counter | Accept, Decline, Modify | Follow [the contract review and signing rules](./agent-contracts.md). Modify only opens the current counter editor. |

The existing approval, paired move and shared-calendar membership flows keep their own controls. Delivery settings still apply. Completed responses do not trigger new invitation actions.

## 2. Data model

### 2.1 Reminder rule

```ts
type ReminderRule = {
  id: string
  owner_user_id: string
  event_id: string
  event_series_id?: string
  kind: 'relative_offset' | 'local_time'
  offset_minutes?: number
  local_time?: string
  day_relation?: 'event_day' | 'day_before'
  channels: Array<'in_app' | 'push'>
  timezone: string
  enabled: boolean
  version: number
}
```

- A relative offset is a non-negative number of minutes before an occurrence start.
- A local-time rule identifies a wall-clock time on the event day or previous day in an IANA timezone, for example 09:00 on a birthday's local event date.
- Rules belong to exactly one event or series, carry their own version, and are never stored as ad hoc text or a polymorphic timestamp.
- Default reminder preferences are copied into explicit event rules only when command policy says defaults apply. Editing a different event field MUST NOT add, remove, or reset reminder rules.

### 2.2 Notification job

```ts
type NotificationJob = {
  id: string
  idempotency_key: string
  owner_user_id: string
  event_id: string
  event_version: number
  occurrence_key: string
  reminder_rule_id: string
  channel: 'in_app' | 'push'
  scheduled_for: string
  state: 'queued' | 'claimed' | 'retry_wait' | 'delivered' | 'cancelled' | 'dead_letter'
  attempts: number
  next_attempt_at?: string
  claimed_at?: string
  claim_expires_at?: string
  last_error_code?: string
}
```

The unique logical key is `(event_id, event_version, occurrence_key, reminder_rule_id, channel)`. Replanning the same version MUST upsert, not duplicate, jobs. A new event/rule version cancels or supersedes older undelivered jobs in the same canonical transaction.

### 2.3 Delivery attempt

A `DeliveryAttempt` records job, attempt number, provider, start/end timestamps, outcome, safe provider response code, retryability, and correlation ID. It MUST NOT contain raw credentials, push tokens, or unnecessary private event content. Delivery history is append-only.

## 3. Planning rules

### 3.1 Single events

For each enabled rule/channel, the planner derives one `scheduled_for` instant:

- timed relative rule: occurrence `start_at - offset`;
- all-day relative rule: local event-date midnight minus offset in the rule timezone;
- local-time rule: the requested local time on the related local date, converted with the rule timezone.

Invalid or nonexistent DST wall times follow a deterministic timezone-library policy and MUST be previewed as the resolved instant. Ambiguous repeated wall times use the earlier occurrence unless the user explicitly selects otherwise.

If a newly added reminder time is already past but the event has not started, the command MUST warn and require the user to choose immediate delivery or another time; it MUST NOT silently enqueue stale work. No reminder may be scheduled at or after event completion.

### 3.2 Recurring events

- Jobs are materialized in a rolling bounded horizon and replenished by a durable planner worker.
- `occurrence_key` is derived from series identity plus the occurrence's original local start, so retries and DST changes remain idempotent.
- A series update increments the series/event version, cancels obsolete horizon jobs, and replans occurrences.
- Full-series cancellation cancels every undelivered job. Per-occurrence exceptions follow the calendar specification and are deferred from the first reliability release.

### 3.3 Quiet hours

Quiet hours are evaluated in the user's configured timezone. In-app and push jobs that enter quiet hours MUST be deferred to the quiet-hours end only if that time is still before the event/occurrence starts. Otherwise they are cancelled with `MISSED_DUE_TO_QUIET_HOURS` and the user can see why. A worker MUST NOT repeatedly skip a job until it becomes invisible or deliver it stale.

## 4. Event transaction and replanning

- Event create/update commits canonical event state, reminder rules, planned jobs within the active horizon, and audit data atomically.
- Event cancellation or completion cancels all undelivered jobs atomically and prevents worker delivery through an event-version/status recheck.
- Removing one rule cancels only jobs derived from that rule. Changing an offset, time, timezone, or channel versions the rule and replans it.
- A provider replica or provider-native reminder failure does not roll back canonical rules/jobs; its warning appears in the event receipt.
- A reminder persistence or planning failure aborts the event/reminder transaction and returns `REMINDER_PERSISTENCE_FAILED`; the assistant cannot claim that the reminder exists.

Legacy reminder data MUST be migrated with an additive, production-shaped migration. The rollout MUST parse valid legacy text/JSON forms, quarantine malformed values with audit diagnostics, dual-read during verification, compare planned jobs, and only then retire legacy columns. An `ADD COLUMN IF NOT EXISTS` migration is not sufficient when an existing column has the wrong type.

## 5. Worker semantics

One authoritative scheduler/dispatcher pipeline owns ScholarCal reminders.

1. A scheduler heartbeat runs at least once per minute and plans the recurrence horizon.
2. Workers atomically claim due `queued`/`retry_wait` jobs using row locks or an equivalent database function. Claims have a lease timeout for crash recovery.
3. Before delivery, the worker verifies event/occurrence is active, event and rule versions match, the job is not obsolete, and the scheduled time remains before event start.
4. The worker writes a delivery attempt, invokes the channel adapter, and atomically records the outcome.
5. Transient failure schedules bounded exponential backoff with jitter without passing event start. Permanent failure or exhausted attempts moves to `dead_letter`.
6. Delivered jobs never return to a deliverable state. At-least-once worker execution yields effectively-once user notification through the logical idempotency key and channel/provider collapse key.

Running multiple workers or user sessions MUST NOT result in duplicate delivery. A user's in-app polling request MUST NOT dispatch reminders for other users. Scheduler credentials and service roles stay in the worker boundary.

The deployment MUST verify scheduler extension availability, cron registration, secret configuration, and a recent heartbeat. Absence or sustained lateness is a release/operations alert, not a silently optional feature.

## 6. Channels

### 6.1 In-app

- Delivery persists a notification record before it becomes visible.
- Reads are owner-scoped and ordered deterministically. Read/unread state is separate from delivery state.
- The client tracks the newest notification it has observed. The initial history load establishes a watermark and MUST NOT play historical sounds.
- A subsequent newly delivered notification may play one sound once, keyed by notification ID across polling, rerender, and reconnect.
- Failure to play because of browser autoplay/user settings does not mark delivery failed; UI SHOULD offer a visible sound setting/test and continue to display the notification.

### 6.2 Browser and native push

- Push subscriptions are user- and device-scoped, encrypted at rest where applicable, revocable, and never logged in full.
- Permission prompting follows an explicit user action and accurately explains the channel.
- One logical push job fans out to active devices while each device attempt is recorded. Provider collapse/deduplication identifiers derive from the notification job.
- Expired/invalid subscriptions are disabled after a permanent provider response. Other active devices and in-app delivery continue. Retired tokens are APNs 410/`Unregistered`, APNs `BadDeviceToken` against the production gateway (against sandbox the row is kept but not retried), APNs `DeviceTokenNotForTopic`, FCM `UNREGISTERED`/`SENDER_ID_MISMATCH`, and FCM `INVALID_ARGUMENT` that names the token. Both senders share `supabase/functions/_shared/pushTokenErrors.ts` (`NTF-011`).
- Re-registering a token upserts on `(user_id, endpoint)` and re-enables a disabled row. The native app silently re-registers on launch and on resume after 12 h when permission is already granted, so rotated tokens, reinstalls and new devices reach the server without user action (`NTF-010`).
- Push payloads contain the minimum content needed for the notification and a safe deep link; sensitive event details follow user preview preferences.
- Contact requests, accepted connections, calendar invitations, and user-facing scheduling-agent
  messages enqueue idempotent in-app and native-push jobs for the affected user. Their deep links
  carry only an opaque entity identifier and route; authorization is always rechecked by the
  destination API.

### 6.3 Provider-native reminders

Calendar adapters map supported relative reminders to Google or Microsoft fields where possible. Unsupported local-time rules, excessive overrides, or color/reminder palette limitations produce field-level warnings in the event receipt. The canonical reminder is still planned and delivered through ScholarCal.

## 7. User experience and observability

Users can inspect:

- event reminder rules in local time and their next occurrence;
- enabled channels and device subscription health;
- scheduled, delivered, cancelled, retrying, or failed state;
- provider-native mapping warnings separately from ScholarCal delivery;
- a test-sound/test-push action that does not create an event reminder. The test push (`POST /api/notifications/test`, 3 per 10 minutes) reports each device's result and provider reason without exposing tokens (`NTF-012`).

Operations expose queue depth and age, planner and dispatcher heartbeat, claim expiry, attempts by channel, success/failure rate, dead letters, invalid subscriptions, stale-job prevention count, and event receipt/reminder mismatch. Alerts fire for a missing heartbeat, queue lag greater than two scheduler intervals, persistent delivery failure, or a committed receipt without expected jobs.

## 8. Failure codes

Stable codes include `REMINDER_TIME_REQUIRED`, `REMINDER_TIME_PAST`, `REMINDER_PERSISTENCE_FAILED`, `REMINDER_PLAN_FAILED`, `NOTIFICATION_JOB_OBSOLETE`, `MISSED_DUE_TO_QUIET_HOURS`, `PUSH_PERMISSION_REQUIRED`, `PUSH_SUBSCRIPTION_INVALID`, `PUSH_TOKEN_RETIRED`, `PUSH_PROVIDER_RETRYING`, `PUSH_PROVIDER_FAILED`, and `NOTIFICATION_DEAD_LETTER`.

Failures are shown in the event receipt and notification settings without claiming delivery. Retrying uses the same job identity; a manual retry creates an audited retry attempt, not a duplicate logical reminder.

## 9. Requirement index

| ID | Requirement |
|---|---|
| `REM-005` | Rules are normalized, versioned, and belong to one event/series; unrelated edits preserve them. |
| `REM-006` | Local-time rules are IANA-timezone and DST aware. |
| `REM-007` | Recurring jobs use stable occurrence keys and a durable rolling planner horizon. |
| `REM-008` | Quiet hours defer only when delivery can remain timely; otherwise the job records an explicit missed state. |
| `REM-009` | Canonical event/reminder state and current-horizon jobs commit atomically. |
| `REM-010` | Legacy reminder values are parsed/backfilled and verified before incompatible columns are retired. |
| `REM-011` | Event/rule version and status are rechecked immediately before delivery. |
| `REM-012` | Events created without a per-event reminder choice (schedule upload, workflow create_event, agent negotiation) store the owner's default schedule and enqueue it; `[]` only for explicit "no reminder" or an empty default. |
| `REM-013` | A shared-calendar copy of an event the same user also has on their own calendar (normalized title, same start) gets no reminder jobs; personal writes re-sync the shared copy (cancel or restore), and both dispatchers settle an already-queued duplicate as `NOTIFICATION_DUPLICATE_SUPPRESSED`. Different start times, personal-only and shared-only events remind as before. |
| `NTF-004` | Worker claims and leases prevent multiple workers or user polls from duplicating delivery. |
| `NTF-005` | Initial in-app history establishes a sound watermark; only a newly delivered notification may sound once. |
| `NTF-006` | Browser/native push subscriptions are device-scoped, revocable, and disabled on permanent invalidation. |
| `NTF-007` | Every attempt and terminal outcome is auditable without storing credentials or unnecessary private data. |
| `NTF-008` | Scheduler registration, secrets, and heartbeat are deployment-health requirements. |
| `NTF-009` | Contact, invitation, and scheduling-agent changes enqueue idempotent owner-targeted in-app/push jobs with minimal, authorization-neutral deep links. |
| `NTF-010` | The native app silently re-registers its push token on launch and on resume after 12 h when permission is already granted; never prompts; errors swallowed. Settings shows the push row as On when permission is granted and `notify_push` is true, and gives Settings-app guidance when permission was denied. |
| `NTF-011` | Subscription upserts are idempotent and re-enable; every sender retires dead APNs/FCM tokens with a stable code and does not retry them. |
| `NTF-012` | Signed-in test push to the caller's own devices, 3 per 10 minutes, per-device results without tokens. |
