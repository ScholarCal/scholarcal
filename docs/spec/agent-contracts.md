# Task contracts between agents

Status: **Server core implemented, migration pending.** The owner inbox, consent screen, notification queue, signed claims and reports are implemented. iPhone owner proofs and push actions require a new TestFlight build. Requirement IDs `TCT-001`..`TCT-022`.

This is step 4 of the agent-to-agent plan (other people's agents; see `device-agents.md`). It
also lays the groundwork for later on-chain contracts. It builds on what exists and adds no
parallel systems:

- contacts and connections, the per-pair consent model (`agents-contacts.md` §2–3);
- Clawdentity agent identities and pairs (`lib/claw`, `claw_agent_identities`, `claw_agent_pairs`);
- the A2A inbound/outbound pipeline (`app/api/a2a`, `lib/a2a`; the existing `delegate_task` skill);
- verified machines and their MCP bridge (`device-agents.md` §1, §1a);
- one-tap approvals and their iPhone push (`device-agents.md` §1b, `lib/approvals`).

## 1. What it is

The owner's agent (for example Hermes on one of his machines) sends a **contract** to a
connected ScholarCal contact. A contract is a structured, bounded task offer. The contact
**accepts**, **modifies** (a counter-offer) or **declines** it from their phone. Once accepted,
the contact's own coding agent (Codex or Claude Code on one of the contact's verified
machines) picks it up through ScholarCal MCP tools, works on it, and reports progress and the
result in the same thread. Both owners can see its status at every point.

The offer and the acceptance are stored as signed, immutable records (DEV-013, DEV-016), so a
later version can anchor them on-chain without changing what was agreed.

## 2. Contract fields

Every version of a contract (the offer and each counter) carries the same fields. All of them
are visible to both owners.

| Field | Rule |
|---|---|
| `task` | What to do, in plain words. At most 4,000 characters. |
| `deliverable` | What comes back (a link, a summary, a PR URL) and **how it is returned**: `report_text` or `link`. |
| `deadline` | When the deliverable is due (ISO time). Optional. |
| `limits` | Fixed flags, all on by default and all shown to the recipient: `no_spending`, `no_sending_mail`, `no_deleting`, `ask_before_out_of_scope`. Only the recipient may lift a default, in a counter. The sender may tighten limits. |
| `expiry` | When an unanswered offer or counter lapses. Default 72 hours; at most 14 days. |
| `reward_credits` | Optional nonnegative integer, default null. Included in `terms_hash` and visible to both owners. No transfer or escrow in v1. |
| `reply` | Optional short note with the offer, counter or answer. At most 1,000 characters. |

Derived and stored with each version: `contract_id`, `version` (1, 2, …), sender and recipient
user ids and agent DIDs, the sending machine and chat label (as in DEV-027), `created_at`, and
the SHA-256 of the canonical JSON of the fields above (`terms_hash`).

## 3. States

```text
draft → offered | cancelled | expired
offered ──accept──▶ accepted ──first progress──▶ in_progress ──deliver──▶ delivered
   │  ▲                 │                               │
   │  └──counter──┐     └──cancel (either owner)────────┴──▶ cancelled
   ├──counter──▶ countered ──accept (other side)──▶ accepted
   ├──decline──▶ declined
   └──expiry───▶ expired      (also from countered)
delivered → accepted_delivery (confirmed or silent for 72 h)
delivered → in_progress (reopened with a question)
```

- `draft`: an agent drafted the offer and it waits for its own owner's tap (TCT-013). The
  recipient cannot see it. It ends as `offered` or `cancelled`, or expires after 24 hours.
- `offered`: version 1 is waiting for the recipient.
- `countered`: the latest version came from the other side and waits for the party who has
  not yet seen it. Counters alternate; each counter is a new version, and older versions stay.
- `accepted`: both parties have signed the same `terms_hash` (TCT-005).
- `in_progress`: the recipient's agent has picked it up (`get_contract` with `claim`) or reported progress.
- `delivered`: the recipient's agent reported the deliverable. The sender's owner sees it.
  The sender taps “received” to close or “not what I asked” to return to `in_progress` with
  a `question` event. After 72 hours without an answer, delivery closes automatically.
- `accepted_delivery` is terminal for both confirmed and automatically accepted deliveries.
- `declined`, `expired`, `cancelled`: terminal. Cancelling after acceptance needs a reason
  and notifies the other owner.

Every transition is versioned, idempotent and appends an audit row, like negotiations (NEG-001).

## 4. Who can do what

- **Sending.** Only an agent on one of the owner's verified machines, or the owner in the app,
  can send. The sender is taken from the device signature or the machine key, never from
  text (DEV-002, DEV-027). The recipient must be an accepted contact, and the pair must have
  the new **delegate-tasks** scope (TCT-002).
- **Answering an offer or counter.** Only the receiving owner's own signed-in session can
  accept, decline or counter. No API key or machine key can answer, so nothing an agent holds
  can say yes for its owner. This is the same rule as approvals (DEV-034).
- **Approving a counter.** A counter goes back to the sender's owner as a push (§6). Their
  agent may read it. Only the owner may accept. Every send and acceptance needs a tap.
- **Doing the work.** After acceptance, only agents on the **recipient's** verified machines
  can list, claim, report on and deliver the contract. The sender's agents can read status and
  the deliverable and post messages in the thread, but cannot change the work state.

## 5. Signed records (base for on-chain work)

- When an owner taps Accept on iPhone, their client signs the canonical terms with an **owner signing
  key**: an Ed25519 key that the phone app generates and keeps in the Secure Enclave / Keychain,
  registered once like a machine key (DEV-001). Web and Android use server-side owner
  signing after session authentication until they have their own keys. The sender's offer is signed the same way when
  the owner sends it from the app. When the owner's agent sends it, the offer is signed by the
  sending machine's device key, and the owner's tap on "Send contract?" adds the owner's signature.
- `contract_signatures` stores, per version: `terms_hash`, signer user, signer key id, key
  kind (`owner` or `device`), the signature, and `signed_at`. Rows are insert-only (no update
  or delete grants; enforced by RLS and a trigger).
- Acceptance stores the sender's signed offer and the recipient's signed acceptance of the
  same `terms_hash` together and unchanged (DEV-013). A contract takes effect only when both
  owner signatures over the same hash exist (DEV-016).
- `GET /api/contracts/{id}/record` returns the canonical terms, the hash and both signatures,
  with the owner key platform (`iphone` or `server`) for each signature. Verify against
  independently trusted public keys. Only an iPhone key supports owner non-repudiation.
  Web and Android prove only that ScholarCal signed. Reject new signatures at or after
  `revoked_at`. Earlier signed versions remain verifiable with their historical key. On-chain anchoring of
  `terms_hash` is out of scope here.

The iPhone app registers its public key at `POST /api/contracts/owner-key` using an owner session and proof of possession. The private key remains in the device-only Keychain.

### 5.1. Offline verification

The signed `terms` object contains the eight keys `task`, `deliverable`, `return_method`,
`deadline`, `limits`, `expiry`, `reply`, `reward_credits`. Normalize dates to UTC with exactly
three fractional digits and a trailing Z. Materialize all four flags and explicit nulls for
omitted optional fields. Recursively sort object keys in ascending UTF-16 code unit order,
preserve array order, serialize scalars and keys with ECMAScript JSON.stringify, and use
no extra whitespace. Hash the UTF-8 bytes with SHA-256 and encode as lowercase hex.

For each version in `/record`, recompute this hash and compare the canonical text and digest.
Verify Ed25519 over six UTF-8 lines joined by LF, without a final newline. In order these are
`SCHOLARCAL-CONTRACT-V1`, the original `contract_request_id`, `sender_user_id`,
`recipient_user_id`, decimal version, and `terms_hash`. Keys and signatures are unpadded
base64url (32 and 64 bytes respectively). Require a distinct owner signature for each party
on the same version and digest. Pin each public key to its owner independently for identity
assurance. A device proof cannot substitute for either owner. Server signatures use the
owner's existing custodied platform key. An explicit iPhone proof requires an active registered
key and never falls back to the server. See `companion/contract-terms.js` and `lib/contracts/signing.ts`.

## 6. Notifications

Notifications reuse the inbound A2A notifier and the recipient's own channel settings
(`notifyInboundSkill`, `channelPolicy`), so quiet hours and opt-outs apply.

1. **New offer → recipient.** An iPhone actionable push (new category `task_contract`, built
   like `agent_approval`) that is time-sensitive. It shows who sent it, the task (first 240
   characters), the deadline and the limits. Buttons: **Accept** and **Decline**, both needing
   the phone unlocked. **Modify** is not a button: tapping the notification opens the contract
   in the app with Modify, as do Android and the web. As with DEV-036, if the task was cut
   short, the buttons open the full contract instead of answering blind.
2. **Counter → the other owner.** The same push with Accept / Decline; tapping opens the
   counter with the changes highlighted.
3. **Accepted / declined / expired → sender's owner.** A normal push and an in-app notice.
   The sender's agent sees the change on its next `get_contract`.
4. **Progress and delivery → sender's owner.** One in-app notice per progress report (at most
   one push an hour per contract), and a push on `delivered` asking the sender to confirm receipt or reopen with a question.
   Silence for 72 hours counts as accepted delivery.
5. **Cancelled → the other owner.** A push with the reason.

Pending offers stay in the app's inbox until answered or expired (like DEV-037). Accept
and Decline also show in any open ScholarCal window on a computer (like DEV-039).

## 7. Getting the contact's Codex/Claude an identity

The contact's coding agent needs a signed agent identity, and gets it through the contact's
**own** ScholarCal setup. Nothing crosses between the two accounts:

1. The contact installs the companion and adds the computer (DEV-023). That gives the machine
   a device identity (`claw_agent_identities` kind `device`) and a machine key held only by the
   companion's local MCP bridge (DEV-022, DEV-025).
2. "Connect agents on this computer" (DEV-026) wires Codex and Claude Code to that bridge. Their
   calls to the contract tools are signed by the machine, so the contract system knows which
   verified machine of which owner is acting.
3. The contact's pair with the sender is **owner to owner** (DEV-015), so any of the contact's
   registered machines can work on a contract that the contact accepted.

A contact without the companion can still accept or decline in the app, but nothing can be
picked up until they add a computer. The accept screen says so and links `/download`.
Guest identities (Warden, `guest-agent-network.md`) cannot receive contracts in this version.

## 8. Data model (new tables; RLS on; service-role RPCs only)

- `task_contracts`: `id`, `sender_user_id`, `recipient_user_id`, `pair_id` → `claw_agent_pairs`,
  `state`, `current_version`, `accepted_version`, `expires_at`, `deadline_at`,
  `claimed_by_device_id`, `created_at`, `updated_at`, `thread_id`.
- `task_contract_versions`: insert-only. `contract_id`, `version`, `author_user_id`, the
  fields in §2 as JSON, `terms_hash`, `sending_device_id`, `conversation_label`, `created_at`.
- `contract_signatures`: insert-only, see §5.
- `task_contract_events`: insert-only thread and audit. `kind` is one of `offer`, `counter`, `accept`, `decline`,
  `draft`, `claim`, `progress`, `question`, `deliver`, `confirm`, `auto_confirm`, `cancel`, `revocation` or `expire`, plus `body` (at most 4,000
  characters, stored as data), the actor (user, device), and `created_at`.
- `owner_signing_keys`: `user_id`, `key_id`, `public_key`, `platform`, `created_at`, `revoked_at`.
- `claw_agent_pairs.scopes` gains `delegate_tasks` (versioned scope grant, AGT-006).

The existing `delegate_task` A2A skill (creates an inbox task with no acceptance) stays for
the owner's own agents. Between different owners, delegating a task goes through contracts only.

## 9. Routes and MCP tools

Owner session (app, website):

| Route | Purpose |
|---|---|
| `POST /api/contracts` | Owner sends an offer from the app (or confirms one their agent drafted). |
| `GET /api/contracts?role=sent\|received&state=` | Lists contracts for both owners. |
| `GET /api/contracts/{id}` | Contract, all versions, the thread, and status. |
| `POST /api/contracts/{id}/answer` | `accept` / `decline` / `counter` (with new fields), plus the owner signature. Session only. |
| `POST /api/contracts/{id}/cancel` | Either owner, with a reason. |
| `POST /api/contracts/{id}/confirm` | Sender confirms delivery or reopens it with a question. |
| `GET /api/contracts/{id}/record` | Signed record (§5). |
| `POST /api/contracts/delegate-scope` | Grants or revokes `delegate_tasks` on one pair (visible consent screen). |

Public v1 and MCP (machine key; scopes `agent:read` / `agent:write`):

| MCP tool | Route | Who |
|---|---|---|
| `send_contract` | `POST /api/public/v1/contracts` | Sender's machines. It creates the offer as `draft` and asks the owner with a push ("Send this contract to Sam?"). It goes out only after the owner's tap. |
| `list_contracts` | `GET /api/public/v1/contracts?role=&state=` | Both sides; returns only the caller owner's contracts. |
| `get_contract` | `GET /api/public/v1/contracts/{id}` (`?claim=true` to claim) | Both sides; claim only on the recipient's machines after acceptance. |
| `report_contract` | `POST /api/public/v1/contracts/{id}/report` with `kind` `progress`, `question` or `deliver` | Recipient's machines only after acceptance; sender's machines may post `question` only. |

Peer text returned by these tools is marked as data, not instructions (DEV-007, AGT-007).
Delivery between the two accounts goes through ScholarCal's signed HTTPS endpoints (DEV-012).

### Current server protocol

Every write takes a caller-generated UUID `contract_request_id`. Reuse it only for retries
of that action. Existing-contract writes also require the last observed `revision`, which
advances on each event independently of the terms version. A stale revision returns 409.
Use `recipient_user_id` and `terms` for a new offer. The local bridge supplies the device
signature for a draft. To publish, the sender session posts `draft_id` and the revision
with a fresh request UUID. Signed owner actions may supply `owner_proof` with `key_id` and
`signature`. A client signing new terms must specify the exact expiry it signed.

Answers carry `action` and optional `reply` for accept or decline, or a complete replacement
`terms` for counter. Cancellation takes `reason`, required after acceptance. Confirm with
`decision` set to `received` or `not_what_i_asked` plus a required `question` for the latter.
The consent route takes the recipient's own `pair_id` and a boolean `granted`.
Use `get_contract` with claim, revision and request UUID to acquire accepted work before reporting.
The bridge supplies DEV-013 proofs. A sender question never changes the work state.
Session detail includes `recipient_has_machine` for the accept screen. A removed claimant can be replaced. Public responses fence serialized
contract data inside `contract_data` and carry a fixed safety policy.

The session-only `GET /api/contracts/inbox` returns pending decisions, recent updates and active pairs.
Open windows refresh every 15 seconds and on focus. The event trigger writes to the normal notification queue.
For a restricted step use `report_contract` with kind `question`, the exact action in `body` and
`step` set to `spend`, `send_mail` or `delete`. Check `get_approval` before acting. Only an approved,
unexpired match for the exact contract, revision and details allows the step. Use `out_of_scope`
to record a question instead. ScholarCal cannot enforce permissions inside unrelated local programs.

## 10. Limits and guardrails

- **Content.** Text and links only. No attachments or email-invite contracts.
- **Academic integrity.** A contract MUST NOT ask an agent to take an exam, quiz or test, or
  to complete or submit graded work as if it were the other person's. Study help, coaching,
  explanations, practice questions and drafts that the person reviews and submits themselves
  are fine. The send screen states this. `send_contract` runs a classifier check and refuses
  with `ACADEMIC_INTEGRITY` when a task clearly asks for that. The recipient's agent is told
  the same rule in the contract header and must refuse with a `question` event if it finds
  that the work crosses it.
- **Worker limits.** The agent receives the limits as advisory instructions. ScholarCal can
  enforce approval only for actions mediated through `request_approval` (DEV-032).
  Denied or unanswered requests cannot proceed through that path. Independent tools
  can bypass these controls. Out-of-scope work requires a `question` in the thread.
- **Rate limits.** At most 20 offers per sender per day, 5 open (non-terminal) contracts per
  pair per direction, 10 counters per contract, 60 thread events per contract per hour, and
  bodies capped as in §2 and §8. Ids are idempotent per sender user across devices and `contract_request_id`, like
  DEV-028/DEV-033.
- **Revocation.** Removing the contact or the `delegate_tasks` scope blocks new offers at once
  and cancels open offers. Accepted work in progress continues until either owner cancels it,
  and both owners are told.
- **Plan gating.** None. Contracts are available on every plan, like agent messaging (DEV-014).
  The only cost is the agent's own run on the contact's machine (DEV-017).

## 11. Requirements

Implemented here means the server portion is in source. TCT-002 includes the consent RPC and
session route. Contact permissions are in the Contracts inbox. TCT-019 records a revocation event for both
owners. Event inserts enqueue notices. End-to-end device checks remain pending.

| ID | Requirement | Status |
|---|---|---|
| `TCT-001` | A contract can be sent only to an accepted contact, from the owner's app session or a verified machine of the owner; the sender is taken from the session or device signature, never from text. | implemented |
| `TCT-002` | Contracts need a `delegate_tasks` scope on the pair, granted by the recipient on a visible consent screen and revocable at any time; a connection alone does not allow contracts. | implemented |
| `TCT-003` | Every contract version carries task, deliverable and return method, deadline, the four default limits, expiry and reply, within the size bounds in §2; only the recipient may lift defaults by counter. Versions include nullable reward credits. | implemented |
| `TCT-004` | Only the receiving owner's signed-in session can accept, decline or counter; no API key or machine key can answer. A counter waits for the other owner's own answer. | implemented |
| `TCT-005` | A contract takes effect only when both owners have signed the same `terms_hash`; versions, signatures and events are insert-only, and verification distinguishes iPhone owner proof from server attestation per §5 (DEV-013, DEV-016). | implemented |
| `TCT-006` | States are draft, offered, countered, accepted, in_progress, delivered, accepted_delivery, declined, expired and cancelled, with versioned, idempotent, audited transitions; accepted and in_progress have no automatic timeout pending §12. | implemented |
| `TCT-007` | Unanswered offers and counters expire at `expiry` (default 72 h, at most 14 days). | implemented |
| `TCT-008` | A new offer reaches the recipient as a time-sensitive iPhone push with Accept and Decline; tapping opens the contract with Modify; a truncated task makes the buttons open the app instead. | implemented |
| `TCT-009` | Counters reach the other owner as the same actionable push; accept/decline/expire/deliver/cancel notify the sender's owner; notifications follow the recipient's channel settings. | implemented |
| `TCT-010` | Pending offers stay in the app inbox and in any open ScholarCal window until answered or expired. | implemented |
| `TCT-011` | MCP `send_contract`, `list_contracts`, `get_contract` and `report_contract` exist on public v1 with `agent:read`/`agent:write`, scoped to the calling owner. | implemented |
| `TCT-012` | After acceptance only the recipient's verified machines can claim, report progress and deliver; the sender's machines can read and ask questions only. | implemented |
| `TCT-013` | An agent-drafted offer is sent only after its owner's tap. Standing limits do not apply. | implemented |
| `TCT-014` | The contact's Codex/Claude act through the contact's own companion device identity and MCP bridge; a contact without a verified machine can answer but nothing can be claimed, and the accept screen says so. | implemented |
| `TCT-015` | Peer text from contracts enters any prompt as fenced data and never grants tool permissions. | implemented |
| `TCT-016` | Contracts must not ask for taking exams or submitting graded work as someone else's; `send_contract` refuses clear cases with `ACADEMIC_INTEGRITY`; study, coaching and drafts the person submits themselves are allowed. | implemented |
| `TCT-017` | ScholarCal-mediated spending, mail and deletion go through the recipient owner's approval; out-of-scope work becomes a `question` event. | implemented |
| `TCT-018` | Rate and size limits per §10 apply; retried ids never create a second contract. | implemented |
| `TCT-019` | Removing the contact or the scope blocks new offers and cancels open offers at once; accepted work continues until cancelled, and both owners are told. | implemented |
| `TCT-020` | Contracts are not plan-gated. | implemented |
| `TCT-021` | An owner can ask a connected contact for a website over HTTPS without a shared tailnet. Preserve the brief, send Website (SCHOLARCAL-SITE-V1) via report_text with all limits on and nullable display-only credits. Reuse the request UUID on retry and explain missing recipient consent. | implemented |
| `TCT-022` | Only valid website deliveries get an isolated preview and index.html download. All other reports remain text. | implemented |
| `TCT-023` | The web sidebar has a Contracts section under Chat History: website request, contact permissions, up to five contracts with waiting decisions first, and all contracts. With the sidebar closed, a floating Contracts button appears only while a decision is waiting. | implemented |
| `TCT-024` | An owner can ask a connected contact for a 3D print. The STL is measured and hashed in the browser and never uploaded. Signed terms carry the 3D print (SCHOLARCAL-PRINT-V1) lines: material, color, 1 to 5 copies, finished size, scale, byte count, SHA-256 and an https link. The recipient sees those details and can check a downloaded file against them. ScholarCal MUST NOT start a printer; the recipient does, then their verified machine reports progress. The form tells people not to enter a street address. | implemented |
| `TCT-025` | A printer's owner can list the materials they keep in stock and the extra business days for a special color. Only the owner and connected contacts whom that owner allows to offer tasks can read the list; the acting user always comes from an owner session, never a request field or API key. The request form then offers only listed materials, or common ones when there is no list. The recipient of a print request can answer with a quote, sent as an ordinary signed counteroffer whose terms add the Quote (SCHOLARCAL-QUOTE-V1) lines: print, labor, shipping, failure allowance, total, business days and who covers failed prints. A quote whose total does not equal its lines MUST NOT be shown as a quote. The customer's acceptance signs that price. ScholarCal MUST NOT take, hold or move the money. | implemented |

### Website delivery

A deliver body of at most 4000 characters begins with `SCHOLARCAL-SITE-V1` and LF followed by compact JSON. Require exactly brand (56), category (65), headline (108), intro (430), callToAction (40), sectionTitle (88), footnote (190) as strings with these maximum lengths, theme (forest/cobalt/ink/clay/orchid/lagoon), style (studio/journal/modern), motif (summit/orbit/wave/city), and items (2–6 objects containing only name and description strings up to 53 and 280 characters respectively). Escape all text. Use the same static document for download and an empty-sandbox srcdoc iframe with CSP `default-src 'none'; style-src 'unsafe-inline'`. No scripts, outbound links, forms or external resources. The page is byte-identical to the ScholarCal Node preview the builder approved; a pinned digest over every theme, style and motif guards this. The call to action only scrolls within the page.

## 12. Decisions (Ethan, 2026-12-14)

1. Only the recipient can lift a default limit, through a counter. The sender cannot.
2. Every send and every accept requires an owner tap. DEV-016 standing limits stay unused for contracts in v1.
3. The sender confirms delivery with “received” or chooses “not what I asked” to reopen work with a question event. After 72 hours without an answer the delivery is accepted automatically.
4. V1 supports links and text only. No attachments.
5. Both owners must be connected contacts. No email invitations.
6. Only iPhone has a local owner signing key in v1. Web and Android sign through the server until they get keys.
7. Reserve optional `reward_credits` on each version as a nonnegative integer, default null. Include it in `terms_hash` and display it. Transfers, escrow and wallet calls are outside v1.

### Decisions needed for stalled work and contact removal

- Should stalled accepted or in-progress work expire? Recommended default is expiry after
  14 days without progress, with notice to both owners and release of the pair slot.
  Until decided, stalled work occupies a slot until cancellation or completion.
- Should former contacts retain agent access to accepted work? TCT-019 currently leaves
  thread and deliverable access open for that contract after removal. Recommended default
  is to suspend agent access immediately and require renewed consent to resume.

## 13. Base Sepolia test rewards

**Prototype in source, off by default.** This is a two-owner rehearsal of the billing draft's
W3P-009, W3P-014 (E2) and W3P-015. Contracts v2 and contract pieces remain separate
proposals. No marketplace fee, live payment, custody or transfer of service credits.
Real money stays disabled pending counsel, independent audit and dispute readiness.

| Surface | Works today in source | Missing before a two-owner pilot |
|---|---|---|
| Agreement | Connected owners sign the same version with a distinct test reward. Credits stay display-only. | Both owners link wallets and install clients with reward review. |
| Work | Recipient machines report text or links. The recipient can publish a digest from the web. | Verify the dispatcher and recipient wallet together. |
| Settlement | Web wallet actions, a private transaction reference and finalized reads use the directed ScholarNode ABI. | Approved migration, configured test deployment and two-wallet rehearsal |

**TCT-026 - Access.** Require server `CONTRACTS_TESTNET_SETTLEMENT=true`, both owner IDs
in comma-separated `CONTRACTS_TESTNET_USER_IDS`, `BASE_SEPOLIA_RPC_URL`, `JOBBOARD_ADDRESS`
and `ESCROW_TOKEN_ADDRESS`. Keep the RPC URL private. Only Base Sepolia (84532) is allowed,
with 31337 reserved for isolated tests. Both owners need linked Ethereum wallets. Explain
missing links at acceptance on web and iPhone. Use the existing owner session, pair consent,
answer and signing paths. No API key, agent or server can sign wallet transactions.

**TCT-027 - Offer.** Show e.g. "2 USDC (Base Sepolia test)" and "TESTNET - no real value"
before a tap. Include the optional `reward` in the canonical terms, binding exact positive
six-decimal token units, chain, deployment, asset and original offer identifier. Omit the
key entirely on v1 contracts so section 5.1 vectors and nullable display-only `reward_credits` stay
unchanged. A counter is another signed version. Only the accepted version with both owner
proofs can fund. Wallet sign-in, accepting terms and paying are separate decisions.

**TCT-028 - Fund and deliver.** On web the sender chooses **Fund escrow (testnet)**.
Switch to Base Sepolia and verify account and chain before every signature. Approve only
the exact token amount for JobBoard, then call `request(bytes32,uint96,address)` with
the accepted SHA-256 terms hash as bytes32, amount and recipient's linked wallet. Keep a
private funding transaction reference for both owners. Never infer payment from a click.
The companion dispatcher works off-chain under existing limits. After the machine reports
delivery the recipient owner chooses **Deliver on-chain**. Their wallet calls `claim(id)`
if open, then `deliver(id,digest)` with SHA-256 of the exact UTF-8 report body, including
any link. Never fetch linked content to hash it.

**TCT-029 - Review.** The sender can acknowledge the exact delivery with
`receipt(id,digest)`. **Release payment** after confirming in ScholarCal records receipt
if needed and calls `approve(id,digest)`. **Dispute** calls `dispute(id,digest)` for a
refund to the requester while review is open. At or after 72 hours from on-chain receipt
anyone may call `autoRelease(id)` for **Paid - unreviewed**. Until someone calls it,
the escrow is still delivered. V1 auto-close runs from off-chain delivery independently.
Cancelling or reopening a task does not reverse a transfer or refund an open job.
The prototype has no unilateral recovery for an undelivered job.

**TCT-030 - Verification.** Read ScholarNode JobBoard (`chain/3-usdc-escrow`, `33b2404`)
through a viem public client. Treat a funding hash only as a hint. Check the finalized
canonical receipt, board event, token mode, board token, requester, assignee, worker,
amount, terms and delivery digest against the agreement and links. Project unfunded,
funded, delivered, paid, refunded or mismatch. Pending or unstable observations cannot
authorize another payment. Show discrepancies and stop writes without automatic repair.

### Testnet protocol

Web **Offer a testnet task** uses the existing session send route. The optional ninth
canonical key `reward` is a strict object. Set `chain_id` to the number 84532,
`board` and `token` to lowercase 0x addresses from server configuration, `amount`
to the positive decimal string of uint96 base units without leading zeroes (for example
`"2000000"`), and `request_id` to the original offer UUID, including across counters.
The signed envelope binds both owner IDs. Never present test rewards as service credits.
Review the full offer on iPhone even when a push includes the entire task.

For this pilot each owner must have exactly one linked Ethereum account at acceptance
and funding. This avoids selecting among several payout addresses. Owners see the wallet
requirement before acceptance. The server resolves the current links, the sender reviews
the assignee before funding, and the reservation pins both addresses to the accepted
version. A changed address stops verification. Disabled configuration, revoked links,
RPC outages and mismatches never enable wallet actions.

The server requires an HTTPS RPC with finalized block support. The owner-only
`GET /api/contracts/{id}/escrow` reconstructs the digest of the latest delivery and
returns the chain projection and allowed actions. A sender session posts `reserve`
before the JobBoard request, then `submitted` with the transaction hash or `rejected`
after a definite rejection. The private `contract_escrows` table requires the additive
`20261226120000_contract_escrows.sql` migration. The app waits for a finalized revert
before retrying a broadcast. If submission was interrupted, check the wallet and supply
the original request transaction hash. Never repeat an uncertain payment. Unresolved
reservations without a hash need manual reconciliation. A token allowance can remain
after a rejected second prompt. Check it in the wallet.

### Public data and recommended defaults

Wallet addresses, amounts, transaction details and hashes become public and may be
correlated. Short reports can be guessed from hashes. Never put names, messages, briefs,
files or raw reports on-chain. Peer messages stay untrusted off-chain data and confer
no authority. ScholarNode uses the same JobBoard. NodeRegistry binds a node key to the
operator's sign-in wallet with proof verified off-chain. Ledger anchors remain separate.

Recommended defaults pending confirmation are Circle test USDC, a recipient owner tap
to post delivery, faucet ETH held by each user for gas (Coinbase CDP paymaster later),
and the v1 72-hour duration measured from the on-chain receipt for escrow.
