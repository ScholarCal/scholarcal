# Personal Planning, Agent API, Skills, and MCP Specification

**Parent:** [ScholarCal Platform Master Specification](./MASTER_SPEC.md)  
**Status:** Target, normative

## 1. Personal planning boundary

ScholarCal's planner operates on one authenticated owner's private instance. A
planning snapshot is an abstraction over authoritative relational state and
optional semantic memory; it is not a raw database export.

The snapshot contains the owner's timezone, bounded free windows, actionable
tasks and deadlines, accessible shared-calendar identifiers/names/roles, and a
small set of relevant scheduling preferences. It MUST NOT expose API keys,
contact-registration internals, unrelated event details, memory metadata, or
another member's private calendar rows.

Task deadlines and current busy time are constraints. Vector memories are
ranking hints only. A preference such as “I like mornings” cannot override a
deadline, conflict, permission, or explicit instruction.

## 2. Time selection and compound requests

When the user supplies an exact valid time, the planner honors it subject to
authorization and conflict policy. When time is omitted and bounded free
windows are available, the planner SHOULD choose concrete candidate times
instead of asking the user to invent times. Work due today is ranked ahead of
flexible work; preparation tied to a trip is placed before departure.

The planner MAY apply visible duration defaults for otherwise-unspecified
tasks. Defaults are assumptions, not remembered facts, and appear in the plan
or receipt. If no safe window exists, the planner asks which constraint may
move; it never silently forces a conflict.

An explicitly commanded safe batch MAY execute inline. Its response names the
completed calendar items in natural language and is backed by step receipts.
A proposed, awaiting, running, conflicted, partial, or failed workflow MUST NOT
be described as done.

Date ranges such as vacations and trips are one inclusive local-date span with
an exclusive persisted end. They MUST NOT collapse to the first day.

### 2.1 Canvas assignment tasks and study proposals

A Canvas assignment with a usable due date is both a provider-owned calendar
projection and an actionable planning deadline. Every successful sync upserts
one owner-scoped task projection using the stable Canvas assignment identity;
sync retries and assignment edits update that task rather than creating another
one. The existing Canvas due-date marker remains a read-only external projection
and is not itself a study block.

Canvas does not provide a reliable effort estimate. ScholarCal therefore applies
a deterministic, bounded default using the assignment title, submission type,
and `points_possible`, and records the rationale as an assumption. An estimate
the owner has subsequently changed is preserved on later syncs. Missing effort
metadata does not block planning and does not become a remembered personal fact.

Sync may calculate owner-scoped, conflict-free study suggestions using the same
deterministic study-plan machinery as a manual `study_plan` or `study_blocks`
request. It MUST NOT create `task_blocks` or study-time `user_events`. Suggestions
identify the source task and disclose their effort assumption; only an explicit
owner confirmation may create a linked task block and calendar event through the
existing task/event command boundary.

## 3. Public API and workflow undo

ScholarCal API keys are opaque, revocable, hashed at rest, and explicitly
scoped. API-key validation runs through a server-only service boundary; every
subsequent data query still filters by the effective owner id. An invalid key
never falls back to an ambient browser cookie.

Natural-language scheduling accepts a caller-generated UUID idempotency key.
Retries of the same instruction reuse that key. Responses expose a stable
stage/status plus receipts so agents can distinguish completed, proposed,
running, and failed work.

A completed assistant workflow can be undone for seven days. Undo is scoped to
the workflow owner, targets only event ids proven by completed create-event
step receipts, and returns per-event receipts. Partial undo is explicit.

### 3.1 Agent read access to notes and meetings

An agent holding an `agent:read` key can list and read the owner's notes and
meetings through the public API, so it can answer "what did we decide in that
meeting" or "pull up my lecture notes" without the owner opening the website.
These endpoints are read-only mirrors of the session-authenticated internal
routes and reuse their query/service layer, so the shape and ownership filter
are identical; only the authentication differs (API key + scope instead of a
browser session). Every query still filters by the effective owner id, and a
record belonging to another user is indistinguishable from one that does not
exist (404), never leaked. Writes to notes and meetings remain session-only;
the public surface exposes reads plus the existing meeting-create.
### 3.2 Agent mail access

An agent holding a scoped key can read and send the owner's mail through their
connected Gmail or Outlook, so a user can triage or send email from any coding
session. `agent:read` lists the inbox (`GET /api/public/v1/mail`) and reads one
message (`GET /api/public/v1/mail/:id`), owner-scoped; a message that isn't the
owner's is `404`. `agent:write` writes an email (`POST /api/public/v1/mail/send`),
but it does not go out on the agent's word: it waits in the owner's chat until
they press Send (SEC-013), and the route answers `202` with the held email's id.
The owner's Send goes through the one send service the session route uses, so
the billing gate, provider scope checks, token refresh, agent-identity
signature, and audit row are identical no matter which route drove the send.
Every agent-written email carries the owner's agent-identity signature.

### 3.3 Agent YouTube ingestion

An agent can hand ScholarCal a public YouTube URL
(`POST /api/public/v1/youtube/summary`, scope `agent:write`) and get back a
meeting the owner can read via `GET /api/public/v1/meetings/:id`. It is the same
ingest the session route runs — media gate, transcript fetch, worker fallback
for videos the request can't transcribe directly, and meeting creation — with an
API key instead of a session. A public video involves no third party, so no
capture-consent obligation attaches; recording live meetings with other
participants (`BOT-*`) is out of scope for the agent surface.

## 4. MCP and skill distribution

The stdio and Streamable HTTP MCP transports use one tool registry. Tools are
thin adapters over the public/canonical API and enforce the same scopes,
idempotency, conflicts, stages, and receipts. Remote MCP credentials are bearer
API keys; keys MUST NOT be placed in URLs, tool output, or logs.

`/skill.md` is the canonical installable ScholarCal skill. `/skills.md` may be
an identical compatibility alias. The skill explains when to load context,
when to schedule or wait, how to interpret receipts, how to undo, and how to
protect owner data. `/openapi.yaml` is the machine-readable REST/MCP contract.

The public marketing and setup surfaces expose one visible, copyable handoff
instruction that sends a compatible agent to the canonical skill. The handoff
does not contain a credential and tells the agent to request a scoped key only
when it is ready to configure access. If browser clipboard access is blocked,
the instruction remains visible and selectable for manual copying.

## 5. Semantic memory

Semantic memory retrieval is owner-scoped in both application code and the
database function. Embeddings are used only to rank relevant memories; recent
owner-scoped records are a graceful fallback when embeddings are unavailable.
Equivalent owner/category/content records are deduplicated. Failure of memory
retrieval does not erase or weaken authoritative calendar/task constraints.

### 5.1 Knowledge index for agent retrieval

The owner's agent can look things up across what ScholarCal already stores —
meeting summaries and transcripts, notes, calendar events, sent mail and the
synced inbox — and follow how they relate. Each source is rendered into
~1,000-token chunks (transcripts grouped by consecutive segments with their
time range), embedded with the same model as semantic memory
(`text-embedding-3-small`, 1,536 dims) and stored in `knowledge_chunks` with a
generated full-text vector. Retrieval blends cosine similarity with keyword
rank so exact names match even when the embedding misses them.

Email is indexed from what the app persists (`sent_emails`, `inbox_messages`);
provider mailboxes are not crawled. A meeting's note is indexed only for what
it adds beyond the meeting summary already indexed for that meeting.

Freshness without polling: triggers on the source tables mark changed sources
in `knowledge_index_queue` (one cheap upsert, never failing the user's write).
The queue is drained for an owner when their agent searches (bounded), after a
meeting finishes processing (after the response), and by the one-off backfill
(`scripts/backfillKnowledge.ts`). No scheduler job is added.

## 6. Requirement index

| ID | Requirement |
|---|---|
| `PLN-001` | A planning snapshot MUST be owner-scoped, range-bounded, redacted, and derived from authoritative calendar/task state plus optional preference memories. |
| `PLN-002` | When a time is omitted and safe free windows exist, ScholarCal SHOULD propose concrete times, prioritizing persisted deadlines and trip dependencies rather than asking the user to invent times. |
| `PLN-003` | Semantic preferences MAY rank valid options but MUST NOT override deadlines, conflicts, permissions, live availability, or explicit instructions. |
| `PLN-004` | A stated multi-day trip/vacation range MUST persist every inclusive local date as one all-day span with an exclusive end instant. |
| `PLN-005` | Compound workflow language MUST derive from persisted step receipts; only completed steps may be described as done, using user-facing rather than internal workflow jargon. |
| `PLN-006` | Research-backed planning MUST bound each lookup, retain source citations, separate findings from assumptions, and schedule only feasible actions after owner-scoped context is evaluated. |
| `PLN-007` | Every synced Canvas assignment with a usable due date MUST upsert one owner-scoped task projection keyed by its stable source identity; retries and source edits MUST update rather than duplicate it, while completed state and owner-edited effort estimates are preserved. |
| `PLN-008` | When Canvas supplies no effort estimate, ScholarCal MUST use a deterministic bounded default derived from available assignment title/type/points metadata, persist its rationale as an explicit assumption, and keep it distinguishable from an owner-supplied estimate. |
| `PLN-009` | Canvas sync MUST NOT create study-time task blocks or calendar events. It MAY produce owner-scoped conflict-free proposals through the existing study-plan machinery, but each proposed block becomes a linked calendar commitment only after explicit owner confirmation. |
| `PLN-010` | When an owner explicitly asks ScholarCal to confirm availability before scheduling, any detected conflict MUST be named in the immediate response with the affected proposed item and actionable resolution; the assistant MUST state which requested mutations, if any, actually completed. |
| `PLN-013` | A multi-item schedule preview MUST check every proposed timed item against the rest of the request, the owner's calendar, and live availability before it is shown, and MUST NOT describe a busy time as open. Any conflict, at preview or at confirmation, MUST name the proposed item with its time and the overlapping event (redacting Calendly titles), state that nothing was added, and offer a resolution. Clock times the owner stated in the current request, including the turns a clarification answer completes (up to the owner's last 3 turns of the same conversation that are still open — every assistant reply after them was a question; a completed exchange or a turn recalled from an earlier session does not count), are not inferred times and MUST NOT be routed to the inferred-time preview. Only a bounded approval such as "schedule them anyway" counts as approving inferred times; an incidental "anyway" MUST NOT. |
| `API-001` | API keys MUST be validated server-side, scope checked, revocable, and followed by explicit effective-owner filters on all data access. |
| `API-002` | Natural-language scheduling MUST accept a UUID idempotency key and return stable stage/status/receipt semantics. |
| `API-003` | Workflow undo MUST be owner-scoped, receipt-targeted, partial-failure aware, and unavailable after seven days. |
| `API-004` | Agent read access to notes (`GET /api/public/v1/notes`, `GET /api/public/v1/notes/:id`) MUST require `agent:read`, filter by effective owner id, and reuse the canonical notes service so a non-owner's note is indistinguishable from a missing one (404). |
| `API-005` | Agent read access to meetings (`GET /api/public/v1/meetings`, `GET /api/public/v1/meetings/:id`) MUST require `agent:read`, filter by effective owner id, and return the same summary/decisions/risks/recommendations/action-items/linked-note shape as the internal route. |
| `API-006` | Agent mail reads (`GET /api/public/v1/mail`, `GET /api/public/v1/mail/:id`) MUST require `agent:read`, filter by effective owner id, and return a non-owner message as 404. |
| `API-007` | Agent mail send (`POST /api/public/v1/mail/send`) MUST require `agent:write` and MUST NOT send: it holds the email for the owner's Send click and answers `202 {status: "held", held_email_id}` (`429` once 25 are waiting, `422` for attachments, which cannot be held yet). The owner's Send goes through the same send service as the session route, preserving the billing gate, provider scope checks, token refresh, agent-identity signature, and audit row (SEC-013). |
| `API-008` | Agent YouTube ingestion (`POST /api/public/v1/youtube/summary`) MUST require `agent:write`, run the same media gate, transcript fetch, worker fallback, and meeting creation as the session route, and produce an owner-scoped meeting readable through the public meetings read. It MUST NOT be a path to capturing live meetings with other participants. |
| `API-009` | Agent calendar targeting (`GET`/`POST /api/public/v1/calendars`) MUST require `agent:read`/`agent:write`, list the implicit Personal calendar plus only the shared calendars the effective owner owns or has accepted, and create owner calendars idempotently by name — concurrent creates of one normalized name converge on the oldest calendar (the newer insert is removed and `created=false` returned) — without ever leaving an ownerless calendar (a failed owner-membership write rolls the calendar back). |
| `API-010` | Agent event management MUST be owner-scoped: `GET /api/public/v1/events` lists ids only from the owner's Personal calendar and accessible shared calendars, returning at most 1,000 events with `truncated: true` whenever more match (detected with an exact server-side count, so API row caps at or below 1,000 cannot hide it); `POST` validates `calendar_id` as writable for the owner (inaccessible → 404, read-only → 403), accepts a bounded RRULE (`DAILY`/`WEEKLY`/`MONTHLY` with `COUNT` or `UNTIL`, ≤ 366 occurrences) expanded in the owner's timezone and conflict-checked as one series, and replays an `idempotency_key` instead of duplicating — the key is bound to the created event through the owner-scoped `event_commands` create row, so a retry after a later update or cancel (which use their own keys) still replays the original event and never inserts a new one; `PATCH`/`DELETE /api/public/v1/events/:id` go through the canonical `/api/events` update/cancel path (version check, live-availability conflict check, reminder resync, provider propagation, audit, receipt). A non-owner's event MUST be 404, and only an event's creator may move it between calendars. |
| `API-011` | Any route that accepts API keys via the shared request authenticator runs on a service-role client and MUST apply the same explicit owner filter RLS would (`GET /api/events` included). |
| `PLN-011` | Planning-context free windows MUST be bounded by a per-request `day_start`/`day_end` window when supplied (end may pass midnight, ≤ 24 h), else by the owner's saved working hours (`user_settings.day_start_hour`/`day_end_hour`), else 09:00–21:00 local, and the response MUST report the window and its source. Returned windows MUST be clipped to the requested `start`/`end` (minutes and display recomputed) so an overnight window never advertises time outside the busy-event read. |
| `PLN-012` | The assistant's deterministic multi-item splitter MUST treat quoted spans ("…", “…”, '…') as indivisible titles and MUST NOT treat `&` as an item separator. |
| `MCP-001` | Local stdio and remote Streamable HTTP MCP MUST share one typed tool registry backed by canonical APIs. |
| `MCP-002` | Remote MCP MUST authenticate bearer keys without leaking credentials and each tool MUST enforce its required API scope. |
| `MCP-003` | The stdio MCP package (`mcp-server/`, `@scholarcal/mcp`) MUST stay publish-ready: public scoped `package.json` with name, semver version, `files`, MIT license, `mcpName`, a README that leads with the hosted endpoint, and a stdio default of `https://scholarcal.com`. `mcp-server/server.json` MUST describe the hosted Streamable HTTP endpoint `https://scholarcal.com/api/mcp` for the official MCP Registry under the same name as `mcpName`, with a secret `Authorization` header. Publishing to npm and the registry is a manual owner step (`HermesWork/scholarcal/positioning/impl/PUBLISH-STEPS.md`). |
| `MCP-004` | MCP MUST expose `request_meeting_with_contact` (maps to API-018) for meetings with another person, and `create_event`'s description MUST say it writes only to the owner's calendars, notifies nobody, and that meetings with a contact go through `request_meeting_with_contact`. Reason: an outside agent booked "founder review" meetings with a contact via `create_event`, so they landed only on its owner's calendar and the contact was never asked. |
| `SKL-001` | ScholarCal MUST publish a canonical installable skill and machine-readable API document whose examples preserve conflict, receipt, privacy, and idempotency rules. |
| `SKL-002` | Public onboarding MUST expose a visible, copyable, credential-free handoff to the canonical skill, explain the copy → paste → least-privilege approval flow, and preserve a selectable fallback when clipboard access is unavailable. |
| `SKL-003` | The canonical skill (`/skill.md`) MUST teach connecting first (hosted MCP at `/api/mcp` with a scoped key, or REST) and then planning, scheduling and calendar/event work; ESP32 hardware and device jobs MUST sit in a later "Labs" section. It MUST NOT tell agents to install a package that is not published. |
| `MEM-001` | Vector similarity lookup MUST be owner-scoped, category/range bounded, expiry aware, and have a non-semantic owner-scoped fallback. |
| `MEM-002` | Equivalent owner/category/content memories MUST deduplicate without making memory availability a prerequisite for authoritative planning. |
| `KNW-001` | The knowledge index MUST cover the owner's meeting summaries, meeting transcripts, notes, calendar events and stored email (sent + synced inbox), keyed `(user_id, source_type, source_id, chunk_index)`. Deleted, soft-deleted, canceled and stale sources MUST NOT be indexed, and a meeting note MUST NOT re-index its appended meeting summary. A calendar event MUST only be indexed and returned while the owner can currently read it under `lib/sharedCalendars/access.ts` (personal event, or a shared calendar they own or are an accepted member of): search/related MUST check current access at query time so revocation is immediate, and access changes MUST enqueue the affected events so their chunks are removed. |
| `KNW-002` | Chunks MUST be ~800–1,200 tokens with a header naming their source; transcripts MUST be grouped from consecutive segments with their time range. Each chunk MUST carry a content hash, and an unchanged chunk that already has an embedding MUST NOT be re-embedded. Embedding calls MUST be batched at ≤ 100 inputs with bounded concurrency, and indexing MUST be skipped when no embedding key is configured. |
| `KNW-003` | When a source shrinks its trailing chunks MUST be deleted; when it is deleted, soft-deleted or canceled all of its chunks MUST be deleted. Backfill reconciliation MUST NOT delete a source's chunks on the strength of a listing alone (a listing can be truncated by API row caps): paged reads MUST continue until an empty page, and a candidate orphan MUST be reloaded and confirmed gone first. |
| `KNW-004` | Changes MUST be captured by enqueue-on-write (database triggers that cannot fail the user's write) and indexed without polling: bounded drain before an owner's search, background drain after meeting processing (on the server-only service-role client scoped to the verified owner id, since the queue is not readable by user-scoped clients), and the backfill. A queue entry re-enqueued while being indexed MUST survive, and concurrent indexers (overlapping searches, background drains, backfill) MUST NOT let an older snapshot of a source overwrite a newer indexed revision: sources are claimed before loading, every enqueue voids the claim, and a source's chunks are replaced in one transaction only while its claim is current (a refused write leaves the entry queued). UPDATE triggers MUST fire on every column a source adapter reads (including metadata-only columns such as note tags/archive state, event all-day/kind/calendar, mail sender/recipients/dates), an owner change MUST enqueue both the old and the new owner, and a meeting-summary change MUST enqueue that meeting's note. A source whose indexing fails MUST stay queued and be retried with capped exponential backoff (no attempt limit that drops it), MUST keep search's `index.pending` true until it is indexed, and MUST be retryable on demand by an operator (backfill `--retry-failed`). |
| `KNW-005` | `knowledge_chunks` MUST have RLS with an owner-only read policy and service-role-only writes; the search RPCs MUST take an explicit owner id, filter every scan by it, and be executable by `service_role` only. The backfill MUST support `--user`/`--all`, `--dry-run` (counts + estimated tokens), and be idempotent and resumable. |
| `API-012` | `GET /api/public/v1/search` MUST require `agent:read`, search only the effective owner's index with optional `types`/`since`/`until`/`limit`, blend semantic similarity with keyword rank (keyword-only when embeddings are unavailable), return at most two chunks per source with that cap applied in the ranking query before the limit (so one long transcript cannot crowd other sources out of the page), and return `source_type`, `source_id`, title, snippet, scores and API/app links. MCP `search_knowledge` maps to it. Retrieval is Pro-only (`PRC-004`): other plans get `403 UPGRADE_REQUIRED`. |
| `API-013` | `GET /api/public/v1/related` MUST require `agent:read` and return, for one of the owner's sources, related items from other sources (semantic neighbours plus same-meeting and same-time links) with reasons; a source outside the owner's index MUST be 404. MCP `find_related` maps to it. Pro-only like `/search` (`PRC-004`). |
| `KNW-006` | Meeting summary and transcript chunks MUST carry who the meeting involved: the session's participants (when present) and a `people` list merged from participants, action-item owners and person names extracted without a model call from the summary, decisions and action items (lowercase phrases such as "golden visa" never become people). Both go into chunk metadata (`participants`, `people`) and the chunk header (`Participants:` / `People:` lines). The meeting-summary document MUST include its action items (owner, task, due date, non-open status). Action-item writes, participant changes and summary writes MUST re-enqueue the meeting's summary and transcript. |
| `KNW-007` | Knowledge search MUST rank a person the query names above incidental mentions: for question-style queries, question/filler words (what, did, say, should, do, I, me, my, meeting, …) MUST be dropped from the keyword half while the embedding still sees the whole question; when the query names someone (a capitalised non-filler word, or a word matching a recorded person), whole-word matches in people/participants metadata, titles and chunk headers, and capitalised mentions in summaries, MUST outrank transcripts that merely repeat the word, with a modest prior for meeting summaries. Queries that name nobody MUST keep the SQL ranking order. |
| `API-014` | `POST /api/companion/ask` (session/cookie or Supabase bearer auth; API keys rejected) and `POST /api/public/v1/ask` (`agent:read` key) MUST answer a natural-language question about the effective owner's meetings: parse the question by rules (a JSON model call only when the rules find no person in a long question), find candidate meetings (participants/title/people-metadata match plus knowledge search), keep the top five, label them M1..M5 newest first with date and title, and make one model call that answers only from that evidence with `[M#]` citations, per meeting by date when several match, without attributing quotes to a named person unless the evidence does, and with `clarify` options when ambiguous. Citations to unknown labels MUST be stripped server-side and an unparseable or failed answer MUST fall back to a meeting list. Response: `{reply, meetings:[{ref, meeting_id, title, started_at, participants, app_link, cited}], clarify?, index_pending}`. Both routes MUST be Pro-only through the same gate as `/search` (`PRC-004`, `knowledgeSearchGate`: `403 UPGRADE_REQUIRED` with `upgrade_url` for Free/Plus/Team Plus, `503 BILLING_LOOKUP_FAILED` when the plan cannot be resolved) before reserving quota, and reserve one weekly `ai_scheduling` call per request, refunded when no validated answer is produced or the request fails. Model calls MUST share a bounded budget (abort on expiry → meeting-list fallback) and the whole ask MUST finish under the route limit; on timeout the call is refunded and the route returns `504 ASK_TIMEOUT`. Matched passages of the meeting's linked note (labelled with unestablished authorship, since notes mix owner writing and auto-appended artifacts) and summary risks are part of the evidence; a full name matches only within one participant or one people entry; an explicit year in a named date ("Nov 16, 2025") is honoured. MCP `ask_knowledge` maps to the public route. |
| `API-015` | An `agent:write` key MAY create or update the owner's notes via internal or public v1 POST/PATCH and MCP `create_note`/`update_note`. The internal routes return 401 for missing scope, public routes return 403 for a valid underscoped key, and foreign notes return 404. Use the canonical note service for owner filtering, Markdown or TipTap content, and version-checked writes. When live credits are enabled for that owner, the key MUST have a current policy with `allow_writes`; note writes carry no tariff. |
| `API-016` | Only during the one-time API key reveal, Settings MUST offer client-side downloads of `scholarcal.env` and `scholarcal-credentials.json`. The secret MUST stay out of stored rows, browser storage and key lists. The stdio MCP server MUST accept a JSON path via `SCHOLARCAL_CREDENTIALS_FILE` or the exported env values. |
| `API-017` | `/openapi.yaml` (`docs/api/scholarcal-openapi.yaml`) is the public agent contract: it MUST document every operation exported under `app/api/public/v1`, plus `/api/mcp` and the workflow status read used by MCP `get_workflow`, each with API-key auth. Session-only, OAuth, webhook and board-firmware routes MUST NOT appear in it; they live in `docs/api/scholarcal-internal-openapi.yaml`, which is not served. |
| `API-018` | `POST /api/public/v1/meeting-requests` MUST require `agent:write` and ask a ScholarCal contact (saved contact name or email) for a meeting through the same agent-to-agent negotiation the in-app assistant uses, offering only times free on the owner's calendar. It MUST NOT write to either calendar before the contact accepts and MUST NOT send email (a target not on ScholarCal returns `not_sent` / `NOT_ON_SCHOLARCAL`). Unknown or ambiguous names MUST return 404 `CONTACT_NOT_FOUND` / 409 `CONTACT_AMBIGUOUS` with candidates, never a guess. The required `idempotency_key` MUST be claimed before anything is sent: a completed key replays the first receipt, a key still being sent returns 409 `IN_PROGRESS`, and a failed send frees the key. |
