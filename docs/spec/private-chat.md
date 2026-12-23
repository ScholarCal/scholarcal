# Private chat

All requirements are **planned**. No product code, dependency, server or production setting changes with this plan. The first part of phase 0 has been run on the owner's PC ([results](#phase-0-results-2026-12-21)). It covers one-to-one encrypted text chat between connected ScholarCal contacts, with an optional disappearing timer, on iPhone first. It also sets out how a friend's own computer can host the chat relay later.

## Principles

- **No message, photo, contact pair or delivery time goes on a blockchain.** A chain is permanent, and even encrypted records reveal who talked and when. Chains are for payments and optional proofs (`PRT-014`).
- **Use established encryption.** ScholarCal does not design a protocol.
- **Say only what is true.** Relays cannot read messages, but can see timing, size, topics and connection addresses. Nobody can stop a screenshot or a modified app.

## Starting point

| Existing piece | Reuse |
|---|---|
| Contact connections, blocking and pairing (`agents-contacts.md`) | Yes. Decides who may start a chat. |
| Native push registration (`mobile/src/lib/pushRegistration.ts`) | Yes, for a generic alert. |
| Capacitor plugins with Swift packages (`mobile/plugins/*`) | Yes, as the pattern for a native chat plugin. |
| Guest agent relay (`guest-agent-network.md`) | Pattern only: opaque envelopes, one-use nonces, seven-day expiry. Its one-shot envelopes to a long-lived recipient key are not a chat protocol with forward secrecy. |
| ScholarCal Node chat (local pilot) | No. Text there is kept in a permanent signed history. |
| Assistant chat (`assistant_chat_sessions`) | No. It is readable by the server by design. |

## Encryption choice

Checked against primary documentation on 2026-12-21.

| Option | For | Against |
|---|---|---|
| **XMTP 8 (recommended)** | MLS (RFC 9420) with forward secrecy. Swift, Kotlin and browser SDKs. Passkey or Ethereum identity. Built-in disappearing settings and push. MIT licensed. Backend runs on any computer with Docker and Postgres 17. | The backend is a release candidate (`8.0.0-rc5`) with no in-place schema upgrade path. Everyone in a conversation must use the same deployment. |
| OpenMLS | The same MLS standard, with full control of the relay design. | We would build and maintain delivery, identity, multi-device, storage and the iPhone bridge. |
| ts-mls | TypeScript, simple for web. | The same work as OpenMLS. Its audit status is unverified. |
| Our own scheme | None. | Not acceptable. |

XMTP now means a backend that ScholarCal operates, not a shared public network. That suits self-hosting, but **one deployment is one point of failure and deployments do not exchange messages.** "Many relays" therefore means each conversation has one home relay, chosen when it starts. If automatic failover between relays becomes a requirement, revisit OpenMLS before phase 4.

Sources: [install](https://xmtp.org/get-started/install/), [self-hosted migration](https://xmtp.org/get-started/migrate-to-self-hosted/), [security](https://xmtp.org/protocol/security/), [backend settings](https://xmtp.org/get-started/run-the-backend/), [disappearing messages](https://xmtp.org/sdk/disappearing-messages/), [Tailscale host](https://xmtp.org/deploy/local-tailscale/), [OpenMLS](https://blog.openmls.tech/).

## Design

```text
iPhone A (keys, messages) --encrypted--> Relay (ciphertext) --encrypted--> iPhone B
     |                                      |
     +-- who may chat, chat address -- ScholarCal -- generic "New message" alert
```

### Identity and trust

ScholarCal stores each person's chat address (XMTP inbox ID) next to their account. Because the server hands out that address, a compromised server could substitute its own. Each phone therefore pins the contact's address on first use, warns when it changes, and offers an in-person code comparison. A passkey is the default signer. A wallet stays optional, so nobody needs crypto to chat.

### Relay

- Separate Postgres and credentials. Never the production Supabase project.
- Callers present a short-lived ScholarCal token. The relay checks it against a published signing key.
- XMTP currently records message expiry but does **not** prune or hide expired rows. ScholarCal must run its own deletion job, also after restoring a backup, before claiming messages are deleted from the relay.
- The relay applies one lifetime to every message. It cannot see a chat's timer, so a one-hour message leaves both phones after an hour while its unreadable copy stays until the relay lifetime ends.

### Notifications

XMTP's Apple push is a silent background notification, which iOS may delay or skip. The planned route is its signed HTTPS hook to ScholarCal, which then sends the visible alert "New message" with no sender or text. Phase 0 must prove this works on a locked iPhone.

### Web

The browser SDK does not encrypt its local database and has no push. Web chat is therefore a later, clearly labelled option. A website can also serve changed code at any time, so the iPhone app is the stronger choice for private messages.

### iPhone screens

1. **Chats**, opened from Contacts and from a contact. The native tab bar stays as it is unless the owner approves a new tab.
2. **Conversation:** messages, sending / sent / failed state, timer in the header, and a countdown on each disappearing message.
3. **Timer:** Off, 1 hour, 24 hours (default) or 7 days. Either person can change it, and the change is shown in the chat.
4. **Safety:** compare codes, block, report, delete chat.
5. **First use:** what is private, what is not, and what happens if the phone is lost.

The plugin wraps the Swift SDK. The database key lives in the iOS Keychain on that device only, and chat files are excluded from device backups.

## Requirements

| ID | Requirement | Status |
|---|---|---|
| `CHT-001` | Only connected contacts who have both turned chat on may start a conversation. Blocking or disconnecting MUST stop new messages in both directions. | planned |
| `CHT-002` | Message text, keys and decrypted previews MUST NOT reach ScholarCal servers, logs, analytics, crash reports or a blockchain. | planned |
| `CHT-003` | Encryption MUST use a maintained MLS implementation at a pinned version. ScholarCal MUST NOT add its own cryptography. | planned |
| `CHT-004` | Keys are created on the device and stored in the platform keychain. The app MUST NOT offer unencrypted native storage. | planned |
| `CHT-005` | The app pins each contact's chat address, warns when it changes and supports comparing a code in person. | planned |
| `CHT-006` | An expired message leaves the screen at its deadline and local storage at the next cleanup. The relay MUST delete all message ciphertext within 24 hours after one fixed lifetime (seven days by default), whatever the chat's timer. The app MUST NOT say the timer deletes the relay copy. | planned |
| `CHT-007` | Before first use and beside the timer, the app states that screenshots and modified apps can keep copies. It MUST NOT promise guaranteed deletion. | planned |
| `CHT-008` | Alerts show no sender or text by default. A failed alert MUST NOT lose the message, which arrives on next open. | planned |
| `CHT-009` | The relay requires authentication, per-person rate limits and size limits, and uses its own database and credentials. | planned |
| `CHT-010` | A sent message shows sending, sent or failed. A retry MUST NOT create a duplicate. | planned |
| `CHT-011` | Assistants, connected agents, API keys and MCP tools MUST NOT read or send private chat. | planned |
| `CHT-012` | People can block, report and delete a chat. A report sends only the messages that person selects, after a preview. | planned |
| `CHT-013` | Losing every device loses the history. Adding a device needs approval from an existing device or the recovery passkey, and shows in open chats. | planned |
| `CHT-014` | A conversation has one home relay. The app shows which one, and MUST NOT move a conversation or fall back to another relay silently. | planned |
| `CHT-015` | A person hosting a relay for friends gets setup, health, backup and deletion checks, and sees no message content. | planned |

## Phases

Each phase ends with a working demo and a decision to continue.

| Phase | Result | Exit check |
|---|---|---|
| **0. Proof** | Backend in Docker on the owner's PC over Tailscale. Two test identities, then a bare iPhone test build. No ScholarCal accounts. | Messages arrive both ways, survive a restart and disappear. The deletion job leaves no expired ciphertext. A visible alert reaches a locked iPhone. |
| **1. Private pilot** | iPhone chat for the owner and invited contacts, behind a flag that is off by default. | `CHT-001` to `CHT-013` pass with two real iPhones and accounts, and an independent security review has no open high findings. |
| **2. No Tailscale needed** | The same relay on a small public host. | A friend chats using only the app. An outage, restore and key rotation are rehearsed. |
| **3. Friend-hosted relays** | A Node add-on runs the relay, and a new conversation can choose it. | `CHT-014` and `CHT-015` pass. Chat on a friend's relay works while scholarcal.com is offline, except for alerts and new contact lookups. |
| **4. Photos and groups** | Encrypted view-once photos, small groups, then optional web chat. | Separate plan first, including abuse handling, storage limits and store rules. |

Phase 0 is small, reversible and needs no production change. If the visible alert or deletion check fails, stop and choose another design before building screens.

## Phase 0 results (2026-12-21)

Run on Windows 11 with Docker, reachable from that PC only: XMTP backend `8.0.0-rc5` (pinned by digest), Postgres 17, `@xmtp/node-sdk` 8.0.0, and two throwaway key-pair identities. All 19 scripted checks passed.

| Area | Result |
|---|---|
| Messages both ways | Pass, first delivery in 0.1 to 0.2 seconds on one PC |
| Sign-in | Pass, missing and wrong keys refused |
| Privacy | Pass, test text absent from the relay database, relay logs and local chat files; signing and database keys absent from the relay database |
| Local storage | Pass, will not open with a wrong key |
| Relay and app restart | Pass, history kept and a message sent while the other person was offline arrived |
| Retry | Pass, the same send key delivered once |
| Disappearing timer | Pass, gone on both sides after four seconds |
| Relay deletion | XMTP alone kept expired rows. A small cleanup job removed them, left commit and identity records, and the chat continued |
| Restored backup | Pass, cleanup removed the expired messages from the restored copy |

What this changed:

- `CHT-006` now uses one fixed relay lifetime, because the relay stores the same expiry for messages with no timer, a 3-second timer and a one-hour timer.
- Someone offline longer than the relay lifetime misses those messages. The app must say so.
- Cleanup must use each row's stored expiry. A first version matched the current lifetime setting and left older messages behind after the setting changed.

Not tested: Tailscale or a second device, an iPhone, passkeys, short-lived ScholarCal tokens, alerts, long-idle devices after cleanup removes expired welcomes and key packages, erasure of deleted rows from database logs or disk, load, and a security review. **Phase 0 is not complete until the iPhone and locked-screen alert checks pass.**

## Risks

- **Release-candidate backend:** pin versions, back up, and treat pilot history as disposable.
- **Metadata:** a relay on a friend's PC lets that friend see connection times and addresses. Tell people before they choose it.
- **Home hosting:** if the PC sleeps, messages wait. Senders see them as not sent.
- **App Store:** user-to-user chat needs reporting, blocking and a contact route, and encryption needs an export answer. Check the current rules before phase 1.
- **Lost phones:** no server recovery is the cost of private keys. Explain it at setup.

## Decisions for the owner

| Decision | Recommendation |
|---|---|
| Encryption library | XMTP 8, re-checked after phase 0 |
| First platform | iPhone only |
| Default timer | 24 hours, with Off available |
| Identity | Passkey by default, wallet optional |
| First relay | Owner's PC over Tailscale, then a small public host |
| Security review | Independent review before anyone outside the pilot |
