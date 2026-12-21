# ScholarCal A2A skills

Discover the live Agent Card at `/.well-known/agent.json` and send JSON-RPC
requests to `/api/a2a`. Every request requires a paired Clawdentity AIT and a
valid `CLAW-PROOF-V1` signature. The caller must set `params.toAgentDid` to the
paired ScholarCal agent DID.

`message/send` accepts a structured `data` part with one of these payloads:

```json
{ "skill": "schedule_meeting", "title": "Project review", "durationMinutes": 30, "proposedTimes": [{ "start": "2026-07-15T14:00:00.000Z", "end": "2026-07-15T14:30:00.000Z" }], "timezone": "America/New_York" }
```

```json
{ "skill": "share_availability", "candidateTimes": [{ "start": "2026-07-15T14:00:00.000Z", "end": "2026-07-15T14:30:00.000Z" }], "timezone": "America/New_York" }
```

Availability responses contain only conflict-free candidate times, opaque
scores, and an unavailable-candidate count. Event titles, attendees, locations,
descriptions, and raw busy windows never cross the trust boundary.

```json
{ "skill": "reschedule", "negotiationId": "11111111-1111-4111-8111-111111111111", "proposedTimes": [{ "start": "2026-07-16T14:00:00.000Z", "end": "2026-07-16T14:30:00.000Z" }], "timezone": "America/New_York", "message": "Could we move this to Thursday?" }
```

Rescheduling is restricted to an active negotiation owned by the recipient and
involving both paired DIDs. It creates conflict-checked candidate rows and a
reviewable counter-proposal; it does not directly rewrite a finalized calendar
event.

```json
{ "skill": "cancel", "negotiationId": "11111111-1111-4111-8111-111111111111", "reason": "No longer needed" }
```

Cancellation has the same owner, participant, pairing, and state-machine
checks. It cancels an active negotiation, not an already finalized booking.

```json
{ "skill": "delegate_task", "title": "Review the project outline", "instructions": "Leave comments for the author.", "dueAt": "2026-07-20T17:00:00.000Z", "priority": "high" }
```

Delegation creates an idempotent task in the user's inbox. Instructions are
stored as notes for human review and are never interpreted as shell commands or
arbitrary executable actions.

Use `tasks/get` with the returned task ID and the same `toAgentDid` to poll
durable status. Task reads are scoped to the authenticated active pair.
