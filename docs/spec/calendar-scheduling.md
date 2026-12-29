# Calendar and Scheduling Specification

**Parent:** [ScholarCal Platform Master Specification](./MASTER_SPEC.md)  
**Status:** Target, normative

## 1. User-visible behavior

ScholarCal can both read and write connected calendars when the user grants write access. Reading and availability checking are related but different:

- ScholarCal may import and display event details from calendars owned or shared with the connected user.
- ScholarCal computes suggestions from a deduplicated local availability projection, then performs a live provider availability check immediately before final commitment.
- A user's agent can use that user's private event details for planning. Other agents receive only candidate availability and protocol acknowledgements.

An event created through ScholarCal always has a canonical ScholarCal record. The user may also select zero, one, or multiple Google or Microsoft destination calendars. External provider copies are replicas whose state is reported separately.

## 2. Command boundary

### 2.1 Event command service

`EventCommandService` is the only target entry point for event mutation. Web forms, assistant tools, public APIs, automations, agent bookings, extensions, and native clients MUST adapt their input to the `EventCommand` defined in the master spec.

Validation order is fixed:

1. Authenticate actor and resolve effective user.
2. Validate command schema, idempotency key, timezone, and operation-specific fields.
3. Authorize event, calendars, participants, agent scopes, and confirmation token.
4. Resolve explicit destinations or user defaults.
5. Normalize local dates/times into canonical semantics.
6. Check expected version for update/cancel.
7. Check the local projection; if finalizing, perform live provider checks.
8. Apply confirmation policy.
9. In one database transaction, persist the canonical mutation, reminders, participants/invitations, provider outbox rows, and audit event.
10. Attempt eligible provider operations and return a server-authored receipt. Durable retry continues for pending operations.

The transaction MUST fail as a unit if canonical state, reminders, invitations, provider operations, or audit cannot be persisted. A provider network failure after the transaction MUST NOT roll back the canonical event; it produces `pending_retry` or `failed` destination state.

### 2.2 Idempotency and concurrency

- `command_id` identifies one logical request and `idempotency_key` deduplicates retries within the actor/operation scope.
- Reusing a key with a different payload MUST return `IDEMPOTENCY_KEY_REUSED` and perform no mutation.
- Replaying the same payload MUST return the original receipt and MUST NOT duplicate events, occurrences, reminders, invitations, or replicas.
- Update/cancel requires `expected_version`; a mismatch returns `VERSION_CONFLICT` with the current version and performs no mutation.
- Agent finalization additionally requires a valid hold and negotiation version.

### 2.3 Assistant behavior

- The assistant MUST maintain one conversation/session identifier and the referenced event ID across follow-ups.
- A follow-up that adds metadata MUST produce an update proposal, not a second create proposal.
- The updated event MUST be excluded from its own conflict check while all other conflicts remain active.
- When one field is missing, the assistant asks only for that field. It MUST NOT invent an end time, reminder timing, destination, participant, or recurrence boundary. A yearly series is the exception to asking: with no stated length it has no boundary at all (`EVT-016`), so the assistant neither invents one nor asks for one (`AST-021`).
- Text such as “done,” “scheduled,” “synced,” or “reminder set” MUST be rendered only from a successful `CommitReceipt`.
- A raw, imperative Google/Outlook destination on a safe single-event create or metadata/reminder update is authorization to execute immediately. It MUST use the normal command/receipt path; participant, time-shape, recurrence, cancellation, conferencing, or inferred-destination changes retain their confirmation policy.

## 3. Event model and time rules

### 3.1 Common fields

An `Event` has an ID, owner, version, lifecycle state, title, optional description/location/conferencing, visibility, color token, timezone, time shape, optional series ID, participants, reminder rules, destination policy, source, created/updated actors, and timestamps.

Lifecycle states are `tentative`, `confirmed`, `cancelled`, and `completed`. Proposals and expiring holds are separate records rather than partially formed events.

### 3.2 Timed events

- Timed events contain `start_at` and `end_at` UTC instants plus the IANA timezone used to interpret the user's local expression.
- `end_at` MUST be after `start_at`.
- If a phrase would place the end before the start, the system MUST ask whether the user means an overnight event, a different meridiem, or another date. It MUST NOT silently reverse the values or propose a negative-duration interval.
- An explicit overnight interpretation advances the end local date by one day and is recorded in the proposal shown for confirmation when required.

### 3.3 All-day events

- All-day events contain `start_date` and exclusive `end_date` in event-local calendar dates. A one-day event has `end_date = start_date + 1 day`.
- All-day availability covers the complete local date in each participant's relevant timezone.
- Provider adapters MUST use each provider's native all-day date representation.
- UI rendering MAY show “all day” but MUST NOT synthesize a 23:59 end time.

### 3.4 Recurrence

The reliability release supports one normalized series rule with:

- frequency: daily, weekly, monthly, or yearly;
- interval greater than zero;
- weekly `by_weekday` with one or more weekdays;
- monthly calendar-day recurrence;
- yearly recurrence on the same month and day (a 29 February series falls on leap years only, matching Google and Outlook);
- one of `count` or inclusive local `until_date`, when bounded; only a yearly rule may be unbounded, and it then repeats until the owner removes it (`EVT-016`);
- event timezone and series start.

Occurrence expansion MUST be deterministic, timezone/DST safe, and use a bounded query window. Updates and cancellations apply to the full series in this release. A request to change one occurrence MUST clearly state that occurrence exceptions are not yet supported and offer full-series change or cancellation; it MUST NOT mutate silently.

## 4. Destinations and provider replicas

### 4.1 Calendar selection

Destination precedence is:

1. valid `destination_calendar_ids` explicitly named or selected in the current command;
2. the user's enabled default destination set;
3. no external destination, yielding a ScholarCal-only event.

An explicit provider phrase such as “Google,” “Outlook,” “both,” or a calendar name MUST resolve to calendars visible and writable by the user. The raw user command is authoritative: deterministic application code MUST preserve an explicitly named provider even if model extraction omits it, and MUST NOT broaden it to another provider. An explicit write imperative is also confirmation for an otherwise safe, non-recurring single-event write, so “add it to Google Calendar” executes once instead of returning a redundant confirmation card. “Google Calendar” or calendar “sync” wording MUST NOT be interpreted as a Google Meet/conferencing request without a separate raw conferencing cue. Ambiguous matches require selection. Read-only calendars are rejected before commit. A no-destination receipt MUST clearly state `SCHOLARCAL_ONLY`; the system MUST NOT choose a random or merely primary provider calendar.

Each user may save at most one default destination per provider. Default switching MUST be atomic under concurrent requests. Disabling a calendar's synchronization also disables and clears its write-default and availability participation; UI controls and API responses MUST show that state consistently. Only active Google/Microsoft integrations may be scheduling preferences.
If a connection expires, is revoked, or changes provider identity, its scheduling preferences MUST be cleared. Reconnecting MUST NOT silently restore them; the user deliberately reselects the destination and availability calendars.
Newly discovered calendars begin with synchronization only; write-default and availability participation require deliberate selection in Settings.

### 4.2 Provider adapter contract

Google and Microsoft adapters implement equivalent operations:

```ts
interface CalendarProviderAdapter {
  ensureFreshCredentials(connectionId: string): Promise<CredentialLease>
  listCalendars(connectionId: string): Promise<ProviderCalendar[]>
  importChanges(cursor?: string): Promise<ImportPage>
  queryBusy(calendarIds: string[], interval: TimeRange): Promise<BusyResult>
  createEvent(operation: ProviderOperation): Promise<ReplicaResult>
  updateEvent(operation: ProviderOperation): Promise<ReplicaResult>
  cancelEvent(operation: ProviderOperation): Promise<ReplicaResult>
  reconcile(replica: EventReplica): Promise<ReconciliationResult>
}
```

- Credential refresh MUST occur before every provider call when expiry is near; one authorization failure MAY trigger a single refresh/retry.
- Provider operation idempotency uses the canonical event, destination calendar, version, and operation. Retries MUST reuse stored external IDs.
- Creation maps title, time/all-day shape, description, location, visibility, recurrence, attendees, conferencing intent, reminders, and color where supported.
- Google invitations MUST request attendee notification when the user confirms an invite. Microsoft invitations use the corresponding Graph attendee behavior.
- Provider-specific reminder or color limitations produce receipt warnings; they do not corrupt canonical values.
- Cancellation MUST use the stored replica identity and preserve an audit/reconciliation tombstone.

### 4.3 Replica and operation states

An `EventReplica` is one canonical event/series on one provider calendar. Its state is `pending`, `synced`, `failed`, `cancel_pending`, `cancelled`, or `needs_reconciliation`. It stores provider/external IDs, last canonical version applied, provider revision/etag, last attempt/error, and timestamps.

A `ProviderOperation` is `queued`, `claimed`, `retry_wait`, `succeeded`, `dead_letter`, or `superseded`. Workers MUST claim atomically and use bounded exponential backoff. A newer event version supersedes an unclaimed obsolete update but MUST NOT bypass required ordered creation or cancellation.

### 4.4 Import and reconciliation

- Provider-owned imports are unique by owner, provider, external calendar ID, and external event ID. Provider IDs MUST never deduplicate events across different ScholarCal users.
- Import is cursor-based when supported, upserts changes, represents all-day and cancelled records, and advances the cursor only after durable page persistence.
- Repeated import MUST be idempotent. An item-level failure MUST retain diagnostic details and prevent a false successful run summary.
- Provider-originated changes to a ScholarCal replica are reconciled according to an explicit ownership policy and surfaced as `needs_reconciliation` when deterministic merge is unsafe.
- Reconciliation repairs a missing replica or stale projection without creating a duplicate or leaving a phantom busy block.

## 5. Availability

### 5.1 Local projection

The availability projection contains:

- confirmed and tentative canonical events;
- expanded recurrence occurrences within the requested interval;
- provider-owned external events from every availability-enabled calendar;
- accepted shared bookings;
- unexpired negotiation holds;
- timezone-correct all-day blocks.

The projection excludes cancelled/completed events, expired holds, superseded provider rows, and duplicate provider/canonical representations of the same event. Conflict logic uses interval overlap (`candidate.start < busy.end && candidate.end > busy.start`), so containment and boundary cases are correct. Touching boundaries are not a conflict.

Projection records carry `source_updated_at`, `last_synced_at`, and freshness state. A stale projection may support a tentative suggestion but MUST NOT be represented as final proof.

### 5.2 Live final check

Immediately before a confirmed create, reschedule, invitation acceptance, or negotiated commit:

1. Gather all availability-enabled calendars for each participant whose agent can check them.
2. Query provider free/busy or the provider's equivalent overlap API for the exact candidate interval.
3. Include canonical events and unexpired holds created after the provider query began.
4. Acquire/validate holds and recheck the canonical version under transaction lock.
5. Record provider, calendars, check time, result hash, and freshness in the audit event.

Provider failure returns `AVAILABILITY_UNVERIFIED`. The default is to block. A human may provide a non-empty override reason after seeing the affected calendars; the receipt records `overridden`. Agent-only commands cannot override.

Calendly is an availability-only provider. A connected Calendly account MUST be queried through
`/user_busy_times` before a timed proposal is finalized, with requested horizons split into
sequential windows no longer than Calendly's seven-day limit. Connection lookup, credential
refresh, persistence, and API failures MUST surface as `AVAILABILITY_UNVERIFIED`; they MUST NOT be
converted into an empty busy result. ScholarCal MUST NOT mirror Calendly bookings into canonical or
external event rows because Calendly exposes no corresponding arbitrary-event write/cancellation
contract and a mirrored copy could become a phantom event.
OAuth token exchanges MUST use Calendly's form-encoded contract. Rotating, single-use refresh
tokens MUST be persisted before use, concurrent refreshes for one connection MUST be coalesced
within a worker, and stale workers MUST NOT overwrite a newer token or expire a successfully
rotated connection.

The reverse direction is mediated by the user's underlying Google/Microsoft calendar rather than a
Calendly write API: Settings MUST explain that the ScholarCal destination calendar has to be
enabled under Calendly's **Check for conflicts** setting and that scheduled work must be Busy.
When a Calendly busy interval rejects a user-visible proposal, the assistant MUST identify Calendly
as the reason (and distinguish a Calendly booking when the provider supplies that classification)
without revealing the booking title or other private metadata.

### 5.3 Peer privacy

An availability response contains only the submitted candidate intervals that are available, opaque policy scores, count of rejected candidates, freshness state, and correlation ID. It MUST NOT contain titles, descriptions, locations, attendees, external IDs, calendar names, or raw busy intervals. Logs and error payloads obey the same restriction.

### 5.4 Public booking links (guests)

A booking link (`/book/<slug>`) is used by people with no ScholarCal account and no session.

- The page, its slot API (`GET /api/book/<slug>/availability`), the booking API (`POST /api/book/<slug>`) and branding assets are reachable signed out. `/book/*` responses are `no-store`, `no-referrer` and `noindex` because the slug is a bearer link.
- Slots are computed server-side from the owner's busy intervals (start, end, all-day only). The guest response contains only open start/end pairs, the duration, the owner's timezone and, if allowed, branding URLs; it never contains event titles, descriptions, locations, attendees, owner IDs, link IDs or raw busy intervals.
- A booking takes name, email and an optional note (≤1000 chars). The server re-derives the offered slots, runs the live final check (5.2), and reserves the slot through `reserve_booking_link_slot`, which holds a per-owner advisory lock and refuses overlap with any confirmed reservation on any of the owner's links. A reservation whose event the owner has deleted (its `event_id` cleared by the foreign key after `event_linked_at` was set) no longer holds time, and the offered slots read the same owner-wide reservations with the same rule, so every link offers exactly what the reservation will accept. The event is created on the link's destination (personal, shared, or connected calendar). ScholarCal sends the guest no email for booking links; the confirmation screen offers an `.ics` download instead.
- Abuse limits: a deployment-wide per-IP and per-slug budget (`consume_booking_link_budget`, HMAC digests only) on reads and bookings; bookings fail closed if the limiter is unavailable; a hidden honeypot field rejects bots; malformed, unknown and inactive slugs return the same 404; new slugs carry 96 random bits.
- Branding (logo, background image, background colour) is per owner, gated by `canCustomizeBookingPage(tier)` (`lib/billing/bookingPageBranding.ts`; every paid tier — Plus and Pro, internal `pro`/`max` and their team variants — and dev; Free users can still create and share links). Uploads accept PNG, JPEG or WebP only (logo ≤1 MB, background ≤3 MB), are decoded, resized and re-encoded to WebP, and are served to guests only through server routes that re-check the owner's tier.

## 6. Invitations and shared booking finalization

- Event participants may be registered ScholarCal users or external email invitees.
- A registered participant is represented by a scheduling invitation governed by [agents-contacts.md](./agents-contacts.md).
- A successful multi-user finalization creates one shared booking identity and one acknowledged participant event view/copy per user. Each participant independently selects destinations.
- Canonical finalization and participant acknowledgements are idempotent. If one participant's provider write fails, the shared booking remains confirmed and that participant sees a retryable replica failure.
- External invitees receive provider/email invitations only after the inviting user confirms the participant-changing operation.

## 7. Receipt and failure semantics

The `CommitReceipt` in the master spec is persisted and retrievable by actor plus command ID. Its `outcome` means:

- `committed`: canonical commit succeeded and every requested immediate destination is synced.
- `partially_synced`: canonical commit succeeded and at least one destination is pending or failed.
- `rejected`: validation, authorization, conflict, version, confirmation, or availability policy prevented all mutation.
- `failed`: an internal failure prevented the canonical transaction; no event mutation exists.

Stable error codes include `INVALID_TIME_RANGE`, `AMBIGUOUS_TIME`, `MISSING_FIELD`, `VERSION_CONFLICT`, `CONFLICT_FOUND`, `AVAILABILITY_UNVERIFIED`, `CONFIRMATION_REQUIRED`, `CALENDAR_NOT_WRITABLE`, `CONNECTION_REAUTH_REQUIRED`, `PROVIDER_RETRYING`, `PROVIDER_FAILED`, `REMINDER_PERSISTENCE_FAILED`, and `IDEMPOTENCY_KEY_REUSED`.

The UI MUST distinguish canonical success from provider success and expose destination-level retry status. A generic 2xx response, model message, queued outbox row, or sent email is not proof of provider synchronization.

## 8. Requirement index

| ID | Requirement |
|---|---|
| `EVT-007` | Omitted update fields remain unchanged; explicitly cleared fields are removed after validation. |
| `EVT-008` | Ambiguous or reversed time input requires clarification and performs no mutation. |
| `EVT-009` | A canonical mutation, reminders, invitations, provider outbox rows, and audit event commit atomically. |
| `EVT-010` | One conversation follow-up retains session and event identity and updates that event. |
| `EVT-011` | Participant-changing, recurring-series, cancellation, conferencing, and availability-override commands require confirmation; a raw explicit provider imperative confirms an otherwise safe destination addition. |
| `EVT-012` | In the web day and week views, overlapping timed events MUST cascade: an event that starts while another is running is offset one level to the right, reaches the right edge and is drawn above the earlier event with an opaque fill and an outline/shadow, so both stay readable and clickable. An event starting less than 30 minutes after a still-running event shares the width side by side with it, so every block keeps a visible title row. Back-to-back events (one ends when the next starts) MUST NOT be treated as overlapping, and all-day events MUST stay out of the timed layout. Cascaded blocks MUST stay at least 45% of the column wide. |
| `EVT-013` | Only the owner may publish or revoke a read-only event URL. Web and iPhone MUST share text and the link. Viewers see title, local time, location and a safe conference URL. The page, ICS and active-contact calendar copy MUST omit notes unless explicitly enabled. |
| `EVT-014` | When creating or editing a personal event on web or iPhone, users MUST be able to add a Google Meet, Teams or Zoom link with a connected account or start connection. Save MUST preserve the event on failure and expose Join on success. |
| `EVT-015` | Web and iPhone event details MUST show ScholarCal invitation status and synced Google and Outlook email attendees with available RSVP values. Owners MUST be able to invite additional contacts explicitly through the existing fixed invitation flow. |
| `EVT-016` | Yearly recurrence is supported; a yearly rule may have no end and then repeats until removed. A series with no end is stored once and its later occurrences are generated for the viewed window. |
| `PRV-004` | A connection refreshes expiring credentials and exposes reauthorization without losing canonical state. |
| `PRV-005` | Import uniqueness is scoped by owner, provider, calendar, and external event ID. |
| `PRV-006` | Update/cancel reaches every stored destination replica and is independently retryable. |
| `PRV-007` | Attendee notification is intentional and occurs only after confirmation. |
| `PRV-008` | Provider-native color/reminder mapping is best effort and returns field-level warnings. |
| `PRV-009` | Import and reconciliation are idempotent and retain actionable item/run errors. |
| `PRV-010` | After a successful, non-empty provider calendar discovery, stored calendars no longer returned by that connection have sync, write-default, and availability participation disabled, and their imported projection is marked stale. |
| `PRV-011` | A Microsoft connection stores the connected Microsoft account's address (Graph `mail`, else `userPrincipalName`) as the integration email, or none when Graph returns neither; it never falls back to the ScholarCal account's own sign-in email. |
| `AVL-005` | Conflict checks use complete interval overlap and include all-day events, recurrence, shared bookings, and holds. |
| `AVL-006` | The exact event being updated is excluded by ID/version, never by title. |
| `AVL-007` | Every final commit records freshness-aware live verification or an explicit human override. |
| `AVL-008` | A provider batch item failure is isolated to the affected calendar. Finalization MAY continue only after an immediate, metadata-minimizing provider-equivalent overlap read verifies that calendar; an unresolved item still blocks, and public errors MUST NOT expose external calendar IDs. |
| `BKL-001` | A booking link page, its slot API, its booking API and its branding assets work with no account and no sign-in; `/book/*` is served `no-store`, `no-referrer`, `noindex`. |
| `BKL-002` | The guest slot response contains only open start/end pairs, duration, owner timezone and gated branding URLs — never event details, owner/link IDs or raw busy intervals. |
| `BKL-003` | A guest books with name, email and an optional note; the event lands on the link's destination calendar and the guest gets an `.ics` download (no outbound email). |
| `BKL-004` | Public booking routes enforce per-IP and per-slug budgets (bookings fail closed), reject a filled honeypot without writes, give unknown/inactive/malformed slugs the same 404, and mint 96-bit slugs. |
| `BKL-005` | A slot is re-validated at booking time (offered set + live check) and reserved under a per-owner lock that refuses any overlap across the owner's links, so concurrent guests cannot double-book; offered slots apply the same owner-wide reservations, and a reservation whose event the owner deleted frees its time on every link. |
| `BKL-006` | Booking-page branding (logo, background image, colour) is available only where `canCustomizeBookingPage(tier)` is true; uploads are type- and size-validated and re-encoded; guests receive it only via server routes that re-check the tier. |
| `BKL-007` | Booking-page branding is edited in Settings → Booking page as one compact card: a logo thumbnail and a background thumbnail, each with Change/Remove, and a colour swatch that saves when it changes (no separate save button). The Meetings booking-link card shows only a small "Customize page" link to it. Thumbnails are served to the signed-in owner only, filtered by their user id. Tiers without `canCustomizeBookingPage` see an upgrade hint. |
| `BKL-008` | On the Meetings booking card, clicking a booking link copies its full URL (Ctrl/Cmd/Shift-click still opens it), and each link has a Delete button that asks to confirm and then turns the link off (`is_active = false`): its page returns the same 404 as an unknown slug and existing bookings stay on the calendar. |
| `AVL-009` | A connected Calendly account participates in live availability through sequential, at-most-seven-day busy-time reads that fail closed; Calendly bookings are never mirrored as events, the shared-calendar reverse path is explained in Settings, and user-visible conflicts identify Calendly without exposing booking metadata. |
