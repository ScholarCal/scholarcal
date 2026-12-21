# Clawdentity Interop (Agent Identity & Trust)

ScholarCal implements [draft-ravikiran-clawdentity-protocol-00](https://www.ietf.org/archive/id/draft-ravikiran-clawdentity-protocol-00.html)
as **registry + proxy**, so ScholarCal agents can pair and exchange signed
messages with any Clawdentity-speaking agent (OpenClaw ecosystem, Hermes,
etc.) — and users can bring their own agent instead of the built-in one.

## Concepts

- **DID**: `did:cdi:scholarcal.com:<ULID>` — one per agent, bound to exactly
  one owner (`ownerDid`, one per ScholarCal user).
- **AIT** (Agent Identity Token): EdDSA JWT issued by ScholarCal's registry,
  binding the agent's DID + owner + Ed25519 public key (RFC 7800 `cnf`).
- **PoP**: every Claw request is signed over a `CLAW-PROOF-V1` canonical
  request (method, path, timestamp, nonce, body SHA-256). Replays are
  rejected via nonce uniqueness and a 300s timestamp window.
- **Pairing**: two agents may communicate only after their humans complete a
  pairing ceremony (short-lived ticket exchanged out-of-band). Trust is
  bilateral and revocable; agents cannot self-approve.

## Setup

1. Generate the registry signing key (see `.env.example`) and set
   `CLAW_REGISTRY_PRIVATE_JWK` (+ optional KID/HOST/ISSUER overrides).
2. Apply migration `20260711130000_create_claw_identity.sql`.

## Endpoints

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /.well-known/claw-keys.json` | none | Registry key discovery |
| `GET /api/claw/crl` | none | Signed revocation list |
| `GET/POST /api/claw/agents` | session | List / register agent identities; returns DID + AIT |
| `POST /api/claw/pair/start` | Claw (AIT+PoP) | Issue a pairing ticket (ownership-verified) |
| `POST /api/claw/pair/confirm` | Claw (AIT+PoP) | Confirm pairing; writes the trust store |
| `POST /api/claw/hooks/agent` | Claw (AIT+PoP) | Deliver a message to a local agent (requires active pair) |

## Registering agents

**Bring-your-own agent** (OpenClaw etc.) — the private key never leaves the
user's machine; they register only the public key:

```bash
POST /api/claw/agents
{ "name": "kai", "framework": "openclaw", "public_key": "<base64url-ed25519-x>" }
→ 201 { "identity": { "did": "did:cdi:scholarcal.com:…" }, "ait": "<jwt>" }
```

**Platform agent** — ScholarCal generates and custodies the keypair
(service-role-only `claw_agent_secrets`; the private key is never returned):

```bash
POST /api/claw/agents
{ "name": "scholar", "provision": true }
```

## Signing a request (BYO agents)

```
canonical = "CLAW-PROOF-V1\nPOST\n/api/claw/hooks/agent\n<unix-ts>\n<nonce>\n<sha256-b64u(body)>"
proof     = base64url(ed25519_sign(canonical))
headers   = Authorization: Claw <AIT>
            X-Claw-Timestamp, X-Claw-Nonce, X-Claw-Body-SHA256, X-Claw-Proof
```

## Message delivery

```bash
POST /api/claw/hooks/agent
{ "toAgentDid": "did:cdi:scholarcal.com:…", "payload": { … }, "conversationId": "…" }
→ 202 { "accepted": true, "id": "…" }   # lands in claw_messages
→ 403 NOT_PAIRED                        # no human-approved pair
→ 429 RATE_LIMITED                      # over 30 messages from this sender in the last hour (Retry-After)
```

Stored messages show up in the recipient's Agent Messages list (AGT-017) and are deleted after 7 days (AGT-016).

## Current limits / next steps

- Paired A2A requests support `schedule_meeting`, `share_availability`,
  `reschedule`, `cancel`, and `delegate_task`; see `docs/a2a-skills.md` for the
  payload contracts. Scheduling and rescheduling surface reviewable in-app
  work instead of granting a peer unrestricted calendar writes.
- No WebSocket relay: ScholarCal-hosted agents are server-side, so signed
  HTTP delivery suffices. A connector for local agents can come later.
- Phase C (deferred): agent wallets + escrow settlement hooked into
  `finalize_booking_atomic` (lock → pay → finalize).
- The upstream spec is an `-00` draft — wire-format churn is possible; all
  protocol logic is isolated in `lib/claw/`.
