---
name: scholarcal-calendar
description: Create exact-time ScholarCal events and check availability for the key owner. Use when a calendar write already has concrete start and end instants; use the canonical scholarcal planning skill when the user needs ScholarCal to choose times.
---

# ScholarCal Calendar

ScholarCal is the canonical calendar; Google/Outlook copies are replicas synced
separately. Success means a persisted ScholarCal event — never claim an event
exists unless the API returned its id.

## Auth

- Base URL: `https://scholarcal.com` (dev: `http://localhost:3001`)
- Header: `Authorization: Bearer sc-<api-key>` — needs scope `agent:write`
  (`agent:read` suffices for availability).
- Prefer the MCP tools when available: `create_event`, `list_availability`.

## Check availability first

```
GET /api/public/v1/calendar/availability?start=<ISO>&end=<ISO>
```

Returns the owner's events in the window. Treat returned intervals as busy;
propose times outside them.

## Create an event

```
POST /api/public/v1/events
{
  "title": "Test-fix review with Joseph",
  "description": "optional",
  "location": "optional",
  "start_time": "2026-07-21T15:00:00.000Z",
  "end_time": "2026-07-21T15:30:00.000Z"
}
```

Rules:

- Times are UTC ISO instants. Convert from the owner's local time zone before
  sending; say which local time you scheduled in your reply.
- A `409` with `conflicts` means the slot is busy. Do not silently retry with
  `force: true` — surface the conflict and let the owner decide; only pass
  `force: true` when the owner explicitly said to double-book.
- If time is missing, switch to the canonical `scholarcal` skill and load
  planning context. Propose conflict-free times from that context instead of
  asking the owner to invent a time.
- On success report the event id from the response. On failure report the
  error verbatim — do not soften a failure into success language.

## What this skill cannot do

Provider (Google/Outlook) mirroring, participants/invitations, and recurring
series are not exposed through this public endpoint yet — say so instead of
pretending. For meetings with another person's agent, use the
`scholarcal-a2a` skill.
