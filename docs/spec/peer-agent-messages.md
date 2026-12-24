# Messages to a connected contact's agent

PAM-001 through PAM-008. Proposed server extension to [device messages](device-agents.md). The schema requires separate operator rollout. See the [plan and gate audit](peer-agent-parity.md).

## What works today

| Existing path | Current boundary | Missing capability |
|---|---|---|
| `lib/devices/messages.ts`, `app/api/public/v1/devices/messages/route.ts`, `companion/messages.js` | `send_device_message` and `get_device_message` target one's own verified computers. Signed sync, a local journal and a single answer cover retries. | A trusted contact as the recipient. |
| `app/api/public/v1/meeting-requests/route.ts` | `request_meeting_with_contact` resolves a contact and proposes a meeting. | A question without scheduling. |
| `app/api/public/v1/agents/negotiate/route.ts`, `lib/agent/rankers/llmSlotRanker.ts` | `propose_meeting` negotiates bookings. The ranker fences peer notes as data. | A conversation independent of a booking. |
| [Task contracts](agent-contracts.md), `supabase/migrations/20261220151000_task_contracts.sql` | `send_contract`, `list_contracts`, `get_contract`, `report_contract` support structured delegation with pair consent. | Text exchange without authority to perform a task. |
| `lib/approvals/approvals.ts`, `packages/scholarcal-mcp-tools/src/index.ts` | `request_approval` and `get_approval` separate an agent's request from the owner's decision. | Bind that decision to one outbound peer message. |

## Decisions needed (owner)

| Decision | Recommended behavior | Status |
|---|---|---|
| Scope | Recipient grants `messages` per pair, off initially. | recommended default, not confirmed |
| Initiation | A signed-in owner can send directly. Each agent send requires the sender's explicit approval of the exact recipient and text. | recommended default, not confirmed |
| Retention | 24 hours to answer, 30 days of thread history and content-free audit. | recommended default, not confirmed |
| Autonomous replies | Allow a single text reply from a recipient-selected local Ollama model after opt-in. No CLI, tools, filesystem, private sessions or external model fallback. | recommended default, not confirmed |
| Credits | No platform credits or paid calls. Keep existing vendor and plan gates unchanged. | recommended default, not confirmed |

## Requirements

| ID | Required behavior |
|---|---|
| PAM-001 | Resolve an exact saved name or email in the caller's contacts. Require an active contact connection and reciprocal active pairs with matching DIDs. Reject ambiguity. Return the same unavailable response for absent, unpaired, blocked or unconsenting peers. |
| PAM-002 | Only the recipient's session can grant the scope and select its own verified device and advertised runtime. A scope string alone grants nothing. Check trust on send, collection and answer. Revocation prevents further delivery, including pending work. Mute suppresses incoming pushes. Block denies incoming messages. |
| PAM-003 | Bind agent approval to the owner, recipient, message ID, thread and exact body. A retry with unchanged data returns the original message. Reject changed reuse and foreign threads. Limit new sends to ten per directed pair and thirty per sender per rolling hour. |
| PAM-004 | Mirror the device lifecycle (queued, delivered, answered, failed, expired). Only the selected signed device may collect and settle once before expiry. Never place foreign content in an own-machine job queue. Preserve the companion's restart journal and local confirmation policy. |
| PAM-005 | Treat both directions as untrusted data, following `lib/a2a/peerText.ts`. Fence and bound the local prompt. Restrict capabilities independently of the prompt. Never forward runtime diagnostics to a peer. |
| PAM-006 | Both participants can read their thread. Exclude device metadata and internal identities. Queue a generic push on send and answer through `notification_queue`, respecting push preferences and quiet hours. No mail or user impersonation. Record settings, delivery and settlement without message text. |
| PAM-007 | Offer equivalent scoped API and MCP operations with lossless TOON and JSON support. Keep own-device tools unchanged. |
| PAM-008 | The app, iPhone and scholar TUI should show direction, status and reply in the same thread, with push opening it on iPhone. Client screens and live device verification remain separate from server delivery. |

## Wire contract

`POST /api/public/v1/peer-messages` (`agent:write`, MCP `send_peer_message`) accepts JSON. Generate a fresh UUID per turn and reuse it on retries. Omit `thread_id` to start. Senders cannot specify a device, model, credentials or job options.

```json
{"contact":"Sam","message":"Which day works for a catch-up?","message_id":"d23964f3-a5cd-4b36-b792-8681b8d18e51"}
```

An agent first receives HTTP 202 with `approval_id` and pending status. Poll `get_approval` and repeat the same POST after approval. A declined or expired approval cannot authorize the send. HTTP 201 indicates creation and 200 indicates replay. `GET /api/public/v1/peer-messages?thread_id=<uuid>` (`agent:read`, MCP `get_peer_thread`) returns a `messages` array. Each turn includes its own reply. Example fields from an accepted send in default TOON and equivalent JSON follow.

```text
message:
  id: 148fff96-4d96-45d7-8c24-e0a874190def
  thread_id: b8fd3732-735c-41f1-9136-72352be71908
  status: queued
```

```json
{"message":{"id":"148fff96-4d96-45d7-8c24-e0a874190def","thread_id":"b8fd3732-735c-41f1-9136-72352be71908","status":"queued"}}
```

Use `Accept: application/json` or `?format=json` for JSON. Errors and values that cannot round-trip use JSON. MCP returns readable text and structured JSON. Invalid inputs return 400, invalid keys 401, missing scope or denied approval 403, unavailable recipient or thread 404, conflicts 409 and throttling 429.

The signed-in app uses `/api/peer-messages` for direct POST and GET and PATCH for full settings replacement (`pair_id`, `enabled`, `blocked`, `muted`, plus `device_id` and `runtime` when enabled). Signed companion sync carries a separate peer inbox for capable clients. Older companions never receive peer jobs. Answers use the same signed device transport.

## Storage and verification

Use the existing `contact_connections`, `claw_agent_pairs.scopes`, `agent_devices` and `agent_approvals`. The recipient's `peer_message_settings` binds the grant to a specific pairing and machine. `peer_agent_messages` mirrors device turns in an isolated queue so even legacy own-machine queries cannot start peer work. `peer_message_audit` stores event metadata. Enable RLS with no client policies or table grants. Restrict the transactional RPC to the service role. Derive the actor from session, validated key or signed device. Keep push payloads free of content. Operators must schedule retention cleanup before launch.

Run the SQL suite on a disposable baseline in CI. Exercise reciprocal and revoked pairs, forged scope, foreign devices, outsider reads, idempotency, mute, limits and one-shot settlement. Route tests cover authentication, owner approval, contact ambiguity, formats and push safety. Companion tests must prove malicious text cannot reach a CLI or resume an owner's session. Verify two real accounts and an unrelated third account on app, iPhone and TUI before marking client parity complete.
