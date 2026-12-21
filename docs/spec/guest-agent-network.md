# Guest Agent Network

- `GNET-001`: RamWarden users MUST register and obtain pairing invitations inside
  Warden without a ScholarCal login. Offline use remains available. ScholarCal
  sign-in is optional and separately authorizes calendar/skill capabilities.
- `GNET-002`: Each installation owns persistent signing and encryption keys.
  Private keys MUST remain local. Public identity is derived from its signing
  key. Registration and every request require proof of possession, bounded clock
  skew and an atomic one-use nonce; retries use a new nonce and stable message ID.
- `GNET-003`: Invitations MUST expire, redeem once atomically, and establish only
  a pending text-communication pair. The inviter explicitly approves the peer's
  identity fingerprint before delivery. Revocation blocks delivery and old
  messages cannot reappear in a later pairing generation.
- `GNET-004`: The relay MUST store opaque encrypted envelopes, not plaintext
  conversations. Only active paired senders may enqueue messages, and only the
  recipient may fetch/ack them. A repeated message ID is idempotent only when
  its recipient and envelope match. Messages expire after seven days.
- `GNET-005`: Guest tables MUST have RLS enabled with no browser roles granted
  direct access. Service-role RPCs MUST scope every operation to the authenticated
  public identity. Guests receive no calendar, account, contacts or payment access.
- `GNET-006`: Only registration may come from an unregistered identity (no nonce or
  budget rows are written otherwise). Outstanding invitations count toward the
  20-pair limit for both sides. Registration and requests MUST use shared atomic rate limits and
  bounded request sizes. Registry keys, invitation codes and content MUST NOT be
  logged. The feature remains off until migrations and deployment checks pass.
- `GNET-007`: The public protocol supports the A2A JSON-RPC message/send and
  tasks/get shapes for encrypted relay messages, with explicit registration and
  pairing extension methods. It does not claim guest calendar scheduling or
  arbitrary local task execution. Incoming peer content is untrusted data and
  never grants local tool permissions by itself.
- `GNET-008`: Guest agents MUST NOT start, receive or store meeting recordings,
  audio or transcripts: no guest method, scope or relay payload carries them.
  Recording belongs to the ScholarCal calendar companion. A guest that asks to
  record (or for a transcript) MUST get `RECORDING_VIA_COMPANION` with the
  `/download` link and the `request_companion_recording` tool name, without
  touching relay storage; `GET /api/agent-network/v1` advertises
  `recording.guestAccess: false`. A Warden that the owner connects with a
  scoped ScholarCal API key may ask the companion to record (`CMP-REC-001`).

The guest identity/relay namespace is separate from existing Clawdentity calendar
identities. Adding guest access MUST NOT relax calendar/account RLS or turn a
message pairing into a scheduling authorization. Optional account linking is a
separate consent flow and does not replace the local identity.
