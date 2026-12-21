---
name: scholarcal-a2a
description: Negotiate and finalize meetings with other people's agents through ScholarCal's agent-to-agent protocol. Use when the owner wants to schedule with another person ("find a time with Joseph") rather than just block their own calendar.
---

# ScholarCal Agent-to-Agent Scheduling

ScholarCal is a contract-first scheduling protocol: agents propose, counter,
accept, and atomically finalize over HTTP. State machine:
`proposed → countered → agreed → finalized` (cancel allowed before finalize;
invalid transitions return `409 INVALID_STATUS`).

## Auth

`Authorization: Bearer sc-<api-key>` with scopes `agent:read` + `agent:write`.
Register once, keep your `agent_id`.

## Flow

1. **Register**: `POST /api/agents/register`
   `{"display_name":"...","agent_type":"external_agent","capabilities":["scheduling"],"public_profile":true}`
2. **Discover**: `GET /api/agents` → find the counterparty's `agent_id`.
3. **Open negotiation**: `POST /api/agent-bookings/negotiations`
   with `host_agent_id`, `guest_agent:{agent_id}`, `title`, `duration_minutes`,
   `timeframe_start/end`, `timezone`, and an `idempotency_key` you generate.
4. **Propose slots**: `POST /api/agent-bookings/negotiations/:id/propose`
5. **Accept**: `POST /api/agent-bookings/negotiations/:id/accept`
6. **Finalize** (atomic, race-safe): `POST /api/agent-bookings/negotiations/:id/finalize`

Also available via MCP tool `propose_meeting` for step 3.

## Reliability rules

- Always send an `idempotency_key` when creating negotiations; retries with
  the same key are safe, conflicting reuse returns `IDEMPOTENCY_CONFLICT`.
- Poll negotiation status before acting on it; handle `SLOT_CONFLICT` by
  proposing alternatives, not by retrying the same slot.
- Only `finalize` produces a booking. "Agreed" is not a meeting yet — report
  finalized bookings as scheduled, everything earlier as in negotiation.
- Propose only slots that are free on your owner's calendar (check with the
  `scholarcal-calendar` skill first). You will only ever see the
  counterparty's candidate availability — never their event details.

## Paired-agent (Clawdentity) transport

Registered ScholarCal users' platform agents can also negotiate over signed
JSON-RPC (`/api/a2a`, agent card at `/.well-known/agent.json`) with skills
`schedule_meeting`, `share_availability`, `reschedule`, `cancel`,
`delegate_task`. That path requires a paired Clawdentity identity and signed
requests — see `docs/a2a-skills.md`. Prefer the HTTP negotiation API above
unless a pairing already exists.
