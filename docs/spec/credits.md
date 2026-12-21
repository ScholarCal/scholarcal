# Credits (normative addendum)

**Status:** phase 1 (shadow meter) implemented; phase 2 internal only, phases 3–4 planned. This page records the owner's credits spec ("ScholarCal Credits implementation spec", draft) and the decisions made since, so later phases build on one source. Requirement IDs are `CRD-NNN`. Where this page and the original draft differ, this page wins.

## 1. Plans and names (owner decision, 2026-11-19)

The draft priced plans as "Pro $4 / Max $8". The live plans are **Free**, **Plus** ($3.99/mo, internal key `pro`) and **Pro** ($7.99/mo, internal key `max`). Credits use these plans:

| Internal tier key | Plan users see | Proposed monthly grant |
|---|---|---:|
| `free` | Free | 100 credits |
| `pro` | Plus ($3.99) | 500 credits |
| `max` | Pro ($7.99) | 1,200 credits |
| `team_pro` | Team Plus (inherits `pro`) | 500 credits |
| `team_max` | Team Pro (inherits `max`) | 1,200 credits |
| `dev` | internal | not metered against a grant |

- `CRD-005` The data model MUST key plans by internal tier only (`billing_tier`). Display names come from `PLAN_CATALOG` and MUST NOT be stored in credit tables or tariffs.
- Optional top-up (planned): $5 once for 500 purchased credits, on any tier, no subscription or automatic reload.

Grants and rates are beta proposals until the shadow data answers the three launch questions in §6.

## 2. Rates (tariff version 1)

| Operation kind | Unit | Credits | Charge rule |
|---|---|---:|---|
| Manual edits, ordinary sync, availability reads, viewing saved results | — | 0 | Never metered. |
| `connected_agent_change` | change | 1 | One successful single-event book/move/cancel through an agent key. No-ops, failures and replays cost 0. Bulk and recurring-series writes are not this tariff (later phases reject them; the shadow meter records `occurrence_count`). |
| `ai_scheduling` | request | 3 | Once per completed ScholarCal AI request (a proposal and its later approval count once). Knowledge `/ask` shares this kind. |
| `youtube_summary` | video up to 30 min | 8 | Per saved summary of a captioned video. Longer videos are quoted separately (the shadow meter records one unit per started 30 minutes, or one when the length is unknown). |
| `meeting_transcription` | started audio minute | 2 | Per started minute, rounded once per recording, not per chunk. |

- `CRD-002` Rates MUST live in versioned `credit_tariffs` rows (operation kind, version, unit, credits per unit, effective range). Operations MUST store the tariff version they were priced with. Tariff edits go through migrations or server administration, never the client.

## 3. Data model

Server-only tables (RLS on, no client grants, service role only), integer and nonnegative credits:

- `credit_wallets` — one per billing account (`account_id` unique), `status` `shadow`/`active`/`suspended`.
- `credit_grants` — monthly allotment, purchase or adjustment; `source_ref` unique; `available + held <= issued`.
- `credit_operations` — one per billable job or calendar operation; unique `(wallet_id, idempotency_key)`; kind, trusted origin (`app`/`connected_agent`), mode (`shadow`/`live`), tariff version, units, quoted max and actual credits, status, provider cost and usage.
- `credit_allocations` — operation ↔ grant funding, unique `(operation_id, grant_id)`.
- `credit_ledger` — append-only (update/delete raise), unique `event_key`.
- `credit_tariffs`, `credit_plan_grants` — versioned rates and grants.
- `credit_topups` — deferred to the purchase phase.

Migration: `supabase/migrations/20261120130000_credits_shadow_meter.sql`.

## 4. Phase 1: shadow meter (implemented)

- `CRD-001` At the existing entitlement checkpoints, the server MUST record what each operation would cost: kind, origin, credits, tariff version and an idempotency key, in `credit_operations` with `mode = 'shadow'`. The checkpoints are: AI scheduling (assistant schedule after a completed model call; knowledge `/ask` when answered), meeting transcription (each settled audio chunk recomputes the recording's total), YouTube summary saves (app, public API and worker), and public API event create/update/cancel by agent keys. The meter MUST never block, hold or charge, and the weekly `feature_policy` limits stay authoritative. Meter failures MUST be swallowed and logged, and recording runs after the response (`after()`). Kill switch: `CREDITS_SHADOW_METER=false`.
- `CRD-006` Origin MUST be derived from the server's authentication result, never from a client field: an agent API key is `connected_agent`; cookie, bearer and companion sessions are `app`. Known gap: queued YouTube jobs do not record who queued them, so worker saves are recorded as `app` with `source = worker`.
- `CRD-003` Where cheaply available, the meter MUST record measured provider usage and an estimated USD cost: audio seconds × the transcription price, and model tokens (including cached input) from Chat Completions `usage` × a price table (`lib/credits/providerCost.ts`, overridable with `CREDITS_MODEL_PRICES_JSON`). Models without a known price record usage with a null cost rather than a guess.
- `CRD-004` `scripts/creditsShadowReport.ts` (admin-only, service role) MUST print per-operation counts, credits and provider cost; simulated credits per account per month against the grant in force that month for the account's tier (flagging months that used the whole grant); and per-tier average/worst provider cost and margin against the plan's list price.

No UI in phase 1.

## 5. Controlled beta (phase 2)

- `CRD-007` Only a server with `CREDITS_LIVE=true` and an exact authenticated owner UUID in comma-separated `CREDITS_LIVE_USER_IDS` MUST use live credits. Default off. For CRD-001 operations choose exactly one path before work. Outside the list preserve shadow and existing limits. Inside, skip the corresponding weekly or media counters and shadow writes. Keep capability gates, scopes, recording-start allowances and rate limits.
- `CRD-008` Activate on first reservation. Under the wallet lock issue one available monthly grant from the effective tier's versioned plan, expiring at the next UTC month boundary for free or the next billing anniversary for paid (monthly slices of annual terms, UTC calendar month fallback without a current term). Never reactivate suspended wallets. Dev keeps top-tier capabilities without drawing a grant. Spend monthly first, then oldest purchases. Record each movement in the append-only ledger.
- `CRD-009` The server MUST quote a versioned maximum, reserve before provider work, then settle at most that amount and release unused credits. No external calls in wallet transactions. Reject stale quotes with QUOTE_EXPIRED (409), insufficient balance with INSUFFICIENT_CREDITS (402). Serialize repeats by owner and operation key. No second provider call for a held or settled key. Failures, unchanged writes and replays spend zero. Reconcile abandoned holds.
- `CRD-010` Charge completed scheduling calls once including proposal/approval, answered asks only, verified successful audio rounded across the recording, one saved summary per video (including queued items), and successful single-event agent changes only. Reject agent series writes. With no duration in the current transcript contract, quote one video unit as in phase 1. Do not price a separate live-caption stream.
- `CRD-011` Bind connected-agent reservations to the validated API key. Require a service-managed policy with monthly cap, counting outstanding holds and actual spend in the UTC month of reservation. Writes additionally require explicit permission. Return AGENT_SPEND_CAP_REACHED (402) on exhaustion. No agent purchase operation.
- `CRD-012` Read-only `GET /api/public/v1/credits` and MCP `get_credits` require agent:read and return the enabled owner's balance, holds and recent activity plus the caller's key totals (CRD-015). Leave `get_usage` intact.

### Web and agent visibility

- `CRD-013` The web sidebar links to Settings → Credits & usage for CRD-007 owners and the authoritative dev tier only. Dev sees Unlimited even outside the rollout. This exception never activates charging.
- `CRD-014` Use the available balance, outstanding reservations, monthly grant and expiry (including before first reservation), effective tariffs and latest 25 live operations. Identify app vs connected agent, key label when available, time, status and actual debit. Display live-only unit estimates beside Ask, meeting recording and YouTube summary actions including playlists.
- `CRD-015` Measure key spend as in CRD-011 across the entire UTC month, including tariff value on dev, with holds separate. The read-scoped HTTP/MCP response adds only the caller's own key totals and cap. Only the verified owner's session may edit an active key's existing cap (whole credits, zero allowed). Never provision a policy or modify write permissions through this UI. No purchase flow.

### Server decision and operations

The route chooses the authority from server environment and verified identity. Only the service role can call the wallet RPCs. The database resolves the fresh tier, prices operations, checks the validated key against its owner, and serializes all money movements on one wallet row. A worker item keeps the operation ID and billing mode assigned at enqueue. Worker completion and the debit commit together. Audio uses the existing attempt token and commits the durable transcript and debit together.

After separate approval and verification of `20261215020000_credits_live.sql`, set `CREDITS_LIVE=true` and `CREDITS_LIVE_USER_IDS=<one internal auth.users UUID>` on the server. No accounts are seeded. For agent operations an administrator must provision `credit_agent_policies(key_id,allow_writes,monthly_cap)` using the validated api_keys UUID. Missing policy denies spending. The cap counts tariff value even on dev, where grant debits are zero. Disable the flag to stop new reservations. Existing worker items retain their mode.

Quotes last at most two minutes. Holds last 15 minutes or 24 hours for videos. Run `select public.credit_reconcile()` with service privileges periodically and repeat while it returns 100. This releases abandoned holds. No scheduler is installed here. For external effects there is a crash window between successful work and wallet settlement. Investigate ambiguous outcomes before retrying. Expired monthly balances are excluded from spending and reads even when a hold later releases.

Use the existing command or action UUID for retries. Ask, public video and playlist clients can send `Idempotency-Key`. Without a key, each independent request is a fresh attempt. Existing durable receipts replay first. Duplicate live reservations return 409 CREDIT_REPLAY. A failed release can be retried after reconciliation.

### Later phases

- **Phase 3 — new-account default.** Pricing page shows grants and a rate table; Billing & Usage shows balance, holds, activity and top-up; Stripe Checkout top-ups fulfilled once per session id.
- **Phase 4 — existing accounts.** Switch paid customers at a renewal boundary after notice; keep purchased credits and active holds; retire weekly counters after the last cohort.
- Spend monthly credits first, then purchased credits oldest first. Free grants reset at the start of each UTC month; paid grants follow the billing period. Monthly credits expire at period end, purchased credits carry forward.

## 6. Decisions still open

- Final rates and grants, after the shadow report shows whether Free covers a useful workflow, whether a connected agent has a clear cost advantage, and whether the most expensive plausible mix is affordable at each price. At 2 credits per minute, Plus's 500 credits buy at most 250 transcription minutes a month.
- Transcription pricing for live captions (realtime vendor cost is higher per minute than batch).
- Weekly transcription caps are a stopgap (PRC-010: 60 / 75 / 170 minutes) until credits replace them. Existing subscribers switched immediately (owner decision 2026-11-19; there were no active paid subscriptions).
