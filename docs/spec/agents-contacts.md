# Agents, Contacts, and Scheduling Invitations Specification

**Parent:** [ScholarCal Platform Master Specification](./MASTER_SPEC.md)  
**Status:** Target, normative

## 1. Boundaries and responsibilities

ScholarCal supports a built-in platform agent for each user and bring-your-own agents. The target stack has three distinct responsibilities:

- **A2A** defines versioned scheduling skills, message envelopes, task status, and negotiation payloads.
- **Clawdentity** defines agent identity, owner binding, proof-of-possession, nonce/timestamp replay defense, pairing, and revocation.
- **ScholarCal booking services** own invitations, availability checks, holds, negotiation state, confirmation policy, and event finalization.

These layers MUST NOT be collapsed. A valid identity does not grant a calendar read, a paired agent does not receive raw event data, and an accepted proposal is not an event until deterministic finalization returns a receipt.

Legacy agent messages, agent negotiations, booking routes, and assistant scheduling routes MAY remain as compatibility adapters, but all scheduling work MUST converge on the single state machine below and `EventCommandService`.

## 2. Contacts and connections

### 2.1 Records

- `Contact` is user-owned address-book data. It contains display name, normalized email/phone references, notes, optional linked user, and timestamps. It never by itself grants access.
- `ConnectionRequest` is a directional request from one ScholarCal user to another with `pending`, `accepted`, `declined`, `cancelled`, or `expired` state.
- `Connection` is the bilateral relationship produced by acceptance. It has two participants, state `active` or `revoked`, scheduling permissions, and timestamps.
- `AgentPair` is trust between two agent identities. Internal platform pairs may be provisioned from an active connection; external agent pairs require the Clawdentity ceremony.

### 2.2 Add-contact flow

1. Normalize name and identifiers without exposing raw normalization results to another user.
2. Store or update the requester's private contact record idempotently.
3. If an eligible ScholarCal account matches, create one pending connection request and show it in the recipient's Contacts inbox.
4. If no account can be disclosed, keep an unlinked contact and offer a conventional invitation. The response MUST NOT reveal whether the address is unregistered, undiscoverable, blocked, or privacy-restricted, except through the narrow registration-only check in `CON-008`.
5. Repeated saves update the private contact and return the existing request/connection state rather than creating duplicates.

Saving a contact MUST NOT automatically accept for the recipient. Blocked users cannot send a request. A user cannot request themselves.

### 2.3 Request actions

- **Accept:** atomically activates the bilateral connection and provisions or activates a scheduling-scoped internal platform-agent pair. Both users see the relationship.
- **Decline:** closes the request without creating a connection or agent pair. The sender sees only a safe terminal state.
- **Cancel:** the sender closes their pending request before acceptance.
- **Revoke:** either participant deactivates the connection and its connection-derived platform-agent pair. Existing events remain; new negotiations are rejected.
- **Block:** additionally prevents new requests and messages according to user policy and is not disclosed beyond a generic rejection.

Every action is idempotent and audited. Concurrent reciprocal requests MUST collapse into one relationship workflow; they MUST NOT create two connections or two pairs.

## 3. Agent identity and authorization

### 3.1 Identity

Each agent identity binds exactly one agent DID, owner DID/user, public key, framework/type, status, and permitted capabilities. Platform-custodied private keys remain in server-only secret storage. Bring-your-own private keys never enter ScholarCal.

Every peer request MUST verify:

1. a valid, unrevoked identity token and signing key;
2. signature over method, path, timestamp, nonce, and body digest;
3. allowed timestamp skew and unique nonce;
4. active bilateral pair between sender and recipient;
5. recipient DID, owner binding, requested skill, and per-pair scope;
6. message/schema version, idempotency key, and payload limits.

Failures use safe stable codes and MUST NOT disclose calendar or contact state. Revocation immediately prevents new peer work; already confirmed events remain governed by their participants.

### 3.2 Pair scopes

The default connection-derived internal pair allows only:

- submit candidate intervals for availability evaluation;
- create and respond to scheduling invitations;
- propose, counter, accept, decline, or cancel negotiations;
- query the status of work initiated by that pair.

It does not allow raw calendar reads, arbitrary event mutation, contact export, mail access, task delegation, or access to another user's unrelated negotiations. Additional skills require separate visible consent and a newly versioned scope grant.

## 4. Scheduling invitations

### 4.1 Invitation types

```ts
type SchedulingInvitation = {
  id: string
  inviter_user_id: string
  invitee_user_id?: string
  invitee_external_address?: string
  kind: 'fixed' | 'flexible'
  title: string
  duration_minutes: number
  timezone: string
  proposed_interval?: { start: string; end: string }
  constraints?: SchedulingConstraints
  state: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired' | 'negotiating' | 'finalized'
  expires_at: string
  version: number
}
```

A fixed invitation contains exactly one proposed interval. On acceptance, the invitee's agent live-checks that slot:

- if available, the services acquire holds and begin acknowledged finalization;
- if unavailable, the invitation becomes a negotiation using its duration and constraints.

A flexible invitation contains duration and constraints/candidates but no committed slot. Acceptance always starts negotiation. Accepting an invitation authorizes this scheduling workflow only; it does not expose either calendar or grant general event-write access.

### 4.2 External invitees

An external/unregistered contact receives a conventional provider/email invitation after the inviter confirms. Delivery does not establish a ScholarCal connection or agent pair. If the invitee later registers, account linking requires verified ownership and explicit acceptance before agent negotiation becomes available.

### 4.3 Event-scoped participant invitations

A participant added while creating or editing an event is not a share grant. Selecting a registered contact in the event editor's participant picker MUST create a scheduling invitation for that event, addressed to the invitee, using the same invitation/negotiation machinery as §4.1 — never a direct write to the invitee's calendar or to any shared calendar the invitee can already read. This is what distinguishes a participant invitation from a shared calendar: shared-calendar membership already grants visibility (`SHR-*`); a participant invitation is opt-in, per event, per invitee, and only becomes an event on the invitee's calendar after they accept.

- `INV-006`: Selecting a registered ScholarCal contact as a participant in the event editor MUST create a fixed `SchedulingInvitation` (§4.1) carrying the event's exact interval, addressed to that contact's linked user. The organizer's own event commits immediately and independently of the invitation's outcome; an unregistered participant instead follows `INV-003`.
- `INV-007`: The invitee MUST be offered exactly three responses: accept, decline, or propose a different time. A different-time response MUST be represented as a counter-proposal on the invitation's negotiation (`AGT-008`), never as a silent edit to the organizer's event; the organizer sees it as a counter to review, not a fait accompli.
- `INV-008`: An event-scoped invitation MUST be delivered through both a push notification (`NTF-009`) and a durable in-app assistant surface. The in-app surface MUST persist, phrased as an outstanding ask (for example, "X invited you to Y — accept, decline, or reschedule?"), until the invitation reaches one of the terminal outcomes in `AGT-012`. Dismissing, missing, or never tapping the push notification MUST NOT expire, decline, or otherwise resolve the invitation.
- `INV-009`: An inline accept/decline action on the push notification MUST invoke the identical authenticated command as the in-app response and MUST re-verify recipient identity and invitation ownership (`SEC-005`) before applying it; the notification payload itself carries no authority.
- `INV-010`: The event MUST NOT appear anywhere on the invitee's own calendar — including any calendar they own or already share — until `NEG-004` finalization produces their acknowledged participant copy. Before that, the invitee has a visible pending invitation and nothing else; the organizer cannot make it appear by any means other than the invitee's acceptance.

## 5. Negotiation protocol

### 5.1 Canonical state machine

```text
pending_invitation
   | accept
   v
negotiating <---- counter ---- proposed
   | decline/cancel/expiry          |
   v                                | accept candidate
terminal                       holding
                                    |
                              commit_request
                                    |
                           participant acknowledgements
                                    |
                           finalized | failed/retryable
```

Canonical negotiation states are `proposed`, `negotiating`, `holding`, `committing`, `finalized`, `declined`, `cancelled`, `expired`, and `failed`. Transitions are deterministic, version-checked, idempotent, and append an audit event.

### 5.2 Message envelope

Every A2A scheduling message contains:

```ts
type SchedulingMessage = {
  protocol_version: string
  message_id: string
  idempotency_key: string
  correlation_id: string
  negotiation_id: string
  negotiation_version: number
  from_agent_did: string
  to_agent_did: string
  sent_at: string
  expires_at: string
  type:
    | 'propose' | 'counter' | 'accept' | 'decline' | 'cancel'
    | 'availability' | 'hold' | 'commit_request' | 'commit_ack' | 'failure'
  payload: VersionedSchedulingPayload
}
```

Messages are durably accepted before processing. Delivery acknowledgment means “stored for processing,” not “proposal accepted” or “event committed.” Task/status reads are scoped to the same active pair and correlation.

### 5.3 Candidate exchange and privacy

- An initiator submits bounded candidate intervals, duration, timezone, expiry, and user-approved constraints.
- Each participant's service evaluates only that participant's calendars and policies.
- The response includes available submitted candidates, opaque scores, freshness, and rejected count. It excludes event details, calendar names, raw busy intervals, and policy explanations that reveal private activity.
- Candidate scores aid ordering but never bypass a conflict, live provider check, consent, or hold.
- Free-form peer text is treated as untrusted annotation and MUST NOT execute tools or alter constraints.

### 5.4 Holds and finalization

- A hold is scoped to user, negotiation, candidate interval, and expiry. It blocks competing ScholarCal finalizations for that user.
- Holds are acquired in a stable participant order to avoid deadlock and are released on counter, decline, cancellation, expiry, or failed terminal finalization.
- Before commit, each agent performs the live availability procedure in the calendar spec and returns a signed/correlated acknowledgement.
- Finalization invokes one idempotent shared-booking command. It creates one shared booking identity and acknowledged participant event views/copies.
- Concurrent attempts are serialized by negotiation version and holds. Exactly one attempt can finalize; all others receive `NEGOTIATION_ALREADY_FINALIZED` or `SLOT_NO_LONGER_AVAILABLE`.
- If the canonical shared booking commits but a participant provider replica fails, finalization remains successful with participant-visible retry state. If canonical finalization fails, no participant may be told the meeting exists.

## 6. Human control and failure handling

- Participant invitations, recurring/bulk requests, cancellation of a finalized event, new destination expansion, and availability override require human confirmation as defined by the master spec.
- A peer agent cannot accept a connection request, widen its own pair scope, approve an availability override, or conceal a partial provider failure.
- Users can inspect pending invitations, negotiation history, candidate proposals, holds, receipts, paired agents, granted scopes, and revocation controls.
- Web and mobile clients expose the same owner-scoped contact requests, active connections,
  calendar invitations, and user-facing agent messages through the canonical APIs. A push or
  deep-link identifier is navigation context only: opening it MUST repeat the normal authenticated
  ownership check and MUST NOT widen access.
- Expired messages, invitations, negotiations, and holds reach an explicit terminal state through a durable sweeper; UI state MUST NOT depend on an open browser.
- Retryable transport/provider errors retain the same message and command idempotency keys. Permanent failures are visible to every affected participant without revealing another user's private cause.

Stable failure codes include `NOT_PAIRED`, `PAIR_REVOKED`, `SCOPE_DENIED`, `REPLAY_REJECTED`, `MESSAGE_EXPIRED`, `NEGOTIATION_VERSION_CONFLICT`, `INVITATION_EXPIRED`, `SLOT_NO_LONGER_AVAILABLE`, `AVAILABILITY_UNVERIFIED`, `CONFIRMATION_REQUIRED`, and `NEGOTIATION_ALREADY_FINALIZED`.

## 7. Requirement index

| ID | Requirement |
|---|---|
| `AGT-005` | Durable message acceptance is distinct from semantic acceptance and final event commitment. |
| `AGT-006` | Pair scope defaults to availability and scheduling negotiation only. |
| `AGT-007` | Free-form peer content cannot execute tools or change validated constraints. |
| `AGT-008` | Revocation blocks new peer work immediately and preserves existing event history. |
| `CON-004` | Saving a registered contact produces one pending incoming request, never silent acceptance. |
| `CON-005` | Reciprocal or repeated requests collapse idempotently into one workflow. |
| `CON-006` | Unlinked contacts remain private and account lookup does not expose registration status, except through the narrow `CON-008` check. |
| `CON-007` | Accepting a connection provisions only a scheduling-scoped internal platform-agent pair. |
| `CON-008` | A registration-only lookup for one complete, syntactically valid address is available to the authenticated owner of the contact being edited while the form is open, is rate-limited per user, and its response reveals only ScholarCal registration status — never connection, block, or pending-request state. |
| `CON-009` | Mobile contact, connection, invitation, and agent-message views use the canonical owner-scoped APIs; deep links select an already-authorized record and never grant access. |
| `INV-004` | Invitation acceptance grants authority only for the specific invitation workflow. |
| `INV-005` | Fixed invitations revalidate their slot; flexible invitations begin negotiation. |
| `NEG-001` | Negotiation transitions are versioned, deterministic, idempotent, and auditable. |
| `NEG-002` | Each participant evaluates its own calendars and returns only candidate-level availability. |
| `NEG-003` | Holds expire durably and allow one winning concurrent finalization. |
| `NEG-004` | Shared finalization requires correlated participant acknowledgements and one canonical receipt. |
| `NEG-005` | Provider replica failure is visible but does not erase a successfully committed shared booking. |
| `SHR-001` | Creating a shared calendar and its owner membership MUST be one atomic transaction; partial ownerless calendars are forbidden. |
| `SHR-002` | Shared-calendar code and schema MUST agree on calendar type, default member visibility, and per-member owner-calendar visibility before deployment. |
| `SHR-003` | Invitations MUST use opaque hashed, expiring, one-time tokens whose role is persisted server-side and cannot be supplied by the join URL. |
| `SHR-004` | Email-bound invitations MUST be accepted only by the matching authenticated identity; link invitations remain bearer capabilities until consumed. |
| `SHR-005` | Invitation previews expose only calendar name/color, owner display name, role, expiry, and current user's consumed state. |
| `SHR-006` | Every shared-calendar route MUST authenticate with `authenticateRequest`, so a bearer token is accepted and an invalid bearer token never falls back to an ambient cookie session. A cookie-only route is unreachable from the native clients. |
| `SHR-007` | Only a calendar's owner may invite to it. Editors may write events but MUST NOT change who can see the calendar. |
| `SHR-008` | An invitation whose email was not delivered MUST be reported as undelivered and MUST surface the one-time link, so the inviter knows delivery is still their responsibility. A roster MUST distinguish accepted members, pending invitations, and unclaimed open links. |
| `SHR-009` | A calendar's owner MUST NOT be removable or demotable by anyone, including themselves; deleting the calendar is the only way to end it. Ownership MUST NOT be grantable as a role. Removing a member MUST also withdraw any invitation outstanding for their address. |
| `SHR-010` | An event MAY appear on several shared calendars. `user_events.shared_calendar_id` remains its home and alone decides who may edit it; additional calendars in `shared_calendar_events` grant visibility only. |
| `SHR-011` | Linking an event to a calendar is a disclosure and MUST require both that the caller owns the event and that they may write to the target calendar. A refusal MUST be indistinguishable from the answer given to a non-member. `POST /api/events` MUST check every extra `shared_calendar_ids` entry (owner or editor) before it writes the event, so a refused link never leaves a half-placed event behind. |
