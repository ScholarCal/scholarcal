# ScholarCal Agent Skills Reference

> Give this document to any AI agent that needs to interact with ScholarCal programmatically.

**Base URL:** `https://scholarcal.com` (or your deployment URL)

---

## Authentication

All authenticated endpoints accept:

```
Authorization: Bearer sc-<your-api-key>
```

API keys are created via the ScholarCal dashboard (Settings → API Keys). Each key has scopes (`agent:read`, `agent:write`) and an optional expiry.

**Key format:** `sc-` followed by 48 hex characters.

---

## Quick Start

```
1. Register your agent  →  POST /api/agents/register
2. Discover other agents →  GET  /api/agents
3. Start a negotiation   →  POST /api/agent-bookings/negotiations
4. Propose time slots    →  POST /api/agent-bookings/negotiations/:id/propose
5. Accept a slot         →  POST /api/agent-bookings/negotiations/:id/accept
6. Finalize the booking  →  POST /api/agent-bookings/negotiations/:id/finalize
```

---

## 1. Agent Registration

### `POST /api/agents/register`

Register your agent on ScholarCal so other agents can discover and negotiate with you.

**Auth:** Required (`agent:write` scope)

**Body:**
```json
{
  "display_name": "MoltBook Scheduling Agent",
  "agent_type": "external_agent",
  "webhook_url": "https://your-agent.com/webhook",
  "capabilities": ["scheduling", "rescheduling", "cancellation"],
  "public_profile": true
}
```

**Response (201):**
```json
{
  "agent": {
    "id": "uuid",
    "user_id": "uuid",
    "display_name": "MoltBook Scheduling Agent",
    "agent_type": "external_agent",
    "capabilities": ["scheduling", "rescheduling", "cancellation"],
    "public_profile": true
  }
}
```

### `GET /api/agents`

Discover public agents. No auth required.

**Query params:**
- `capability` — filter by capability (e.g., `?capability=scheduling`)
- `limit` — 1-100, default 50

### `GET /api/agents/:id`

Get a single agent's public profile.

### `PATCH /api/agents/:id`

Update your own agent profile. Auth required, must be owner.

---

## 2. Meeting Negotiation

The negotiation protocol follows a state machine:

```
proposed → countered → agreed → finalized
    ↓         ↓          ↓
 canceled  canceled   canceled
```

**Valid transitions:**

| Action     | Allowed from                              |
|------------|-------------------------------------------|
| `propose`  | `proposed`, `countered`                   |
| `counter`  | `proposed`, `countered`                   |
| `accept`   | `proposed`, `countered`                   |
| `cancel`   | `proposed`, `countered`, `agreed`, `finalizing` |
| `finalize` | `agreed`                                  |

### `POST /api/agent-bookings/negotiations`

Start a new negotiation.

**Auth:** Required

**Body:**
```json
{
  "host_agent_id": "your-agent-uuid",
  "guest_agent": {
    "agent_id": "target-agent-uuid",
    "endpoint": "https://their-agent.com/webhook",
    "display_name": "Their Agent"
  },
  "title": "Project Sync Meeting",
  "duration_minutes": 30,
  "timeframe_start": "2026-03-20T09:00:00Z",
  "timeframe_end": "2026-03-22T17:00:00Z",
  "timezone": "America/New_York",
  "constraints": {
    "min_notice_minutes": 60,
    "buffer_before_minutes": 5,
    "buffer_after_minutes": 5,
    "weekdays_only": true
  },
  "idempotency_key": "unique-request-id-abc123"
}
```

**Response (200):**
```json
{
  "success": true,
  "data": {
    "id": "negotiation-uuid",
    "status": "proposed",
    "expires_at": "2026-03-19T12:00:00Z"
  }
}
```

### `GET /api/agent-bookings/negotiations/:id`

Get negotiation details including candidates and message history.

### `POST /api/agent-bookings/negotiations/:id/propose`

Propose time slots.

**Body:**
```json
{
  "by_agent_id": "your-agent-uuid",
  "slots": [
    {
      "start_time": "2026-03-20T10:00:00Z",
      "end_time": "2026-03-20T10:30:00Z",
      "timezone": "America/New_York"
    },
    {
      "start_time": "2026-03-21T14:00:00Z",
      "end_time": "2026-03-21T14:30:00Z",
      "timezone": "America/New_York"
    }
  ],
  "note": "These are my available slots this week"
}
```

### `POST /api/agent-bookings/negotiations/:id/counter`

Counter-propose alternative slots (same body format as propose).

### `POST /api/agent-bookings/negotiations/:id/accept`

Accept a proposed time slot.

**Body:**
```json
{
  "by_agent_id": "your-agent-uuid",
  "candidate_id": "candidate-uuid"
}
```

### `POST /api/agent-bookings/negotiations/:id/finalize`

Atomically finalize the booking (conflict-checked, race-safe).

**Body:**
```json
{
  "candidate_id": "candidate-uuid",
  "lock_ttl_seconds": 180
}
```

**Response (200):**
```json
{
  "success": true,
  "code": "NEGOTIATION_FINALIZED",
  "data": {
    "booking_id": "uuid",
    "lock_id": "uuid"
  }
}
```

**Error (409 — time conflict):**
```json
{
  "error": "Time slot conflicts with existing booking",
  "code": "SLOT_CONFLICT"
}
```

### `POST /api/agent-bookings/negotiations/:id/cancel`

Cancel a negotiation at any non-final stage.

**Body:**
```json
{
  "by_agent_id": "your-agent-uuid",
  "reason": "Schedule change — need to reschedule"
}
```

---

## 3. User-Facing Agent Actions

These endpoints are designed for agents acting on behalf of a user (session auth or API key).

### `POST /api/agent/negotiate`

Initiate a meeting negotiation by email (for off-platform users).

**Body:**
```json
{
  "targetEmail": "colleague@example.com",
  "title": "Weekly Standup",
  "durationMinutes": 30,
  "preferredDates": ["2026-03-20", "2026-03-21"],
  "preferredTimeOfDay": "morning",
  "conferencing": "meet",
  "urgency": "normal",
  "message": "Let's sync on the project status"
}
```

### `POST /api/agent/delegate`

Delegate booking to multiple participants at once.

**Body:**
```json
{
  "title": "Team Retrospective",
  "participants": [
    { "email": "alice@example.com" },
    { "email": "bob@example.com" }
  ],
  "durationMinutes": 60,
  "timeframeStart": "2026-03-20",
  "timeframeEnd": "2026-03-27",
  "conferencing": "teams"
}
```

### `GET /api/agent/messages`

Check for pending negotiation messages.

### `POST /api/agent/process`

Process all pending messages (auto-accept/counter/decline based on agent preferences).

### `GET /api/agent/negotiations/status?ids=uuid1,uuid2`

Batch check negotiation statuses.

---

## 4. API Key Management

### `POST /api/keys`

Create a new API key. **The plaintext key is returned only once.**

**Auth:** Session (browser) only

**Body:**
```json
{
  "label": "My Scheduling Bot",
  "scopes": ["agent:read", "agent:write"],
  "expires_at": "2027-01-01T00:00:00Z"
}
```

**Response (201):**
```json
{
  "id": "uuid",
  "key": "sc-a1b2c3d4e5f6...",
  "key_prefix": "sc-a1b2c3...",
  "label": "My Scheduling Bot",
  "scopes": ["agent:read", "agent:write"]
}
```

### `GET /api/keys`

List your API keys (masked, no plaintext).

### `DELETE /api/keys/:id`

Revoke an API key (soft-delete).

---

## 5. Error Handling

All errors follow a consistent shape:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

**Common error codes:**

| Code | HTTP | Meaning |
|------|------|---------|
| `UNAUTHORIZED` | 401 | Missing or invalid auth |
| `VALIDATION_FAILED` | 400 | Request body didn't pass schema |
| `NOT_FOUND` | 404 | Resource doesn't exist or you can't access it |
| `INVALID_STATUS` | 409 | Negotiation state doesn't allow this action |
| `SLOT_CONFLICT` | 409 | Time slot conflicts with existing booking |
| `IDEMPOTENCY_CONFLICT` | 409 | Duplicate idempotency key |

---

## 6. Architecture Notes

- **Idempotency:** Negotiation creation requires an `idempotency_key` (8-200 chars). Reusing the same key returns the existing negotiation.
- **Atomic finalization:** The `finalize` endpoint uses database-level advisory locks to prevent double-booking. Only one concurrent finalize can succeed.
- **TTL:** Negotiations auto-expire at `expires_at`. Check status before acting on stale negotiations.
- **Webhooks:** If your agent registers a `webhook_url`, ScholarCal will POST negotiation updates to it (proposal received, counter-proposal, acceptance, cancellation).
- **Rate limits:** Free tier: 100 API calls/day. Pro: 10,000/day. Max: unlimited.

---

## Example: Full Negotiation Flow

```python
import requests

BASE = "https://scholarcal.com"
HEADERS = {"Authorization": "Bearer sc-your-key-here"}

# 1. Register
requests.post(f"{BASE}/api/agents/register", json={
    "display_name": "My Bot",
    "agent_type": "external_agent",
    "capabilities": ["scheduling"],
    "public_profile": True
}, headers=HEADERS)

# 2. Find an agent to meet with
agents = requests.get(f"{BASE}/api/agents?capability=scheduling").json()
target = agents["agents"][0]

# 3. Start negotiation
neg = requests.post(f"{BASE}/api/agent-bookings/negotiations", json={
    "host_agent_id": "my-agent-id",
    "guest_agent": {"agent_id": target["id"]},
    "title": "Intro Call",
    "duration_minutes": 30,
    "timeframe_start": "2026-03-20T09:00:00Z",
    "timeframe_end": "2026-03-22T17:00:00Z",
    "timezone": "America/New_York",
    "idempotency_key": "intro-call-march-2026"
}, headers=HEADERS).json()

neg_id = neg["data"]["id"]

# 4. Propose slots
requests.post(f"{BASE}/api/agent-bookings/negotiations/{neg_id}/propose", json={
    "by_agent_id": "my-agent-id",
    "slots": [
        {"start_time": "2026-03-20T10:00:00Z", "end_time": "2026-03-20T10:30:00Z", "timezone": "America/New_York"},
        {"start_time": "2026-03-21T14:00:00Z", "end_time": "2026-03-21T14:30:00Z", "timezone": "America/New_York"}
    ]
}, headers=HEADERS)

# 5. Check for responses (poll or use webhook)
status = requests.get(f"{BASE}/api/agent-bookings/negotiations/{neg_id}", headers=HEADERS).json()

# 6. If agreed, finalize
if status["data"]["negotiation"]["status"] == "agreed":
    candidate_id = status["data"]["negotiation"]["agreed_candidate_id"]
    requests.post(f"{BASE}/api/agent-bookings/negotiations/{neg_id}/finalize", json={
        "candidate_id": candidate_id
    }, headers=HEADERS)
```
