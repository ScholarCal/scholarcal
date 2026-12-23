# Device agents: verified machines and the default agent connection

Status: step 2 of the agent-to-agent plan (design doc "ScholarCal agent-to-agent
messaging: current state and design", 2026-11-21). Step 1 (inbox cleanup) is PR #83.
This module covers the owner's own computers. Messages that start an agent on another of
the owner's machines (the first part of step 3) are built: see section 1a. Direct Tailscale
transport, encrypted instructions, travelling approvals, local-model runtimes and other
people's agents (step 4) are planned below and not built yet. The owner’s agent
account roster is planned in section 1c.

## 1. Model

- A **device** (machine) is one of the owner's computers running the ScholarCal
  companion. It is a Clawdentity identity of kind `device` (bring-your-own-key path,
  `lib/claw`), with one row in `agent_devices`.
- The companion generates the device's Ed25519 key on first use and keeps the private
  half sealed by the OS keychain (Electron `safeStorage`: macOS Keychain, Windows DPAPI).
  Only the public key reaches the server.
- Every request the companion makes for the machine is signed with that key
  (CLAW-PROOF-V1 canonical form, `Authorization: ScholarCal-Device <device id>` plus the
  `X-Claw-*` headers). Nonces are single-use (`claw_request_nonces`).
- The owner approves each machine once: the signed-in desktop app hands its companion a
  single-use, 30-minute code (`POST /api/devices/enrollment-codes`, desktop main process
  only), the companion asks "Add this computer to your ScholarCal machines?", and the
  owner's Add tap registers the key (`POST /api/devices`, signed with the new key). There
  is no confirmation step between the owner's machines after that.
- Presence is per device: the companion checks in about once a minute
  (`POST /api/devices/heartbeat`), and a machine is online when its last check-in is at most
  3 minutes old. The older per-user `companion_presence` is unchanged.
- The machine has one ScholarCal key for its agents (`POST /api/devices/mcp-key`, scopes
  `agent:read`, `agent:write`), held by the companion and added inside its local MCP bridge
  (`http://127.0.0.1:47821/mcp`, or `companion/mcp-stdio.js` for apps that start MCP servers
  as a command). Chats never see or store a key. Each chat gets an automatic conversation
  label (its MCP session id, forwarded as `X-ScholarCal-Conversation`) that carries no
  authority.
- The companion connects the agent apps it finds (Claude Code at user scope over HTTP,
  Codex and the Claude desktop app over stdio) by default, and its menu has
  "Connect agents on this computer" and an on/off switch. It never overwrites a
  `scholarcal` entry the owner set up by hand.
- Settings, Agents, Your machines lists each machine with its status and runtimes, and
  lets the owner rename or remove it. Removing a machine revokes its key and identity, so
  every chat on it loses access at once; the companion forgets its key on the next check-in.

## 1a. Messages between the owner's machines

- The robot's menu has **Message an agent…** on every plan. Its window (a local page,
  `companion/message.html`) lists the owner's machines, lets the owner pick the agent
  (Claude Code or Codex) and shows recent messages with their answers. Agents send the same
  way with MCP `send_device_message` and read the answer with `get_device_message`.
- A message is one row in `device_messages`: target machine, sending machine (from the
  device signature or the machine's key, never from text), the sending chat's label,
  `message_id` (unique per target), `thread_id`, body (at most 8,000 characters), status
  `queued → delivered → answered | failed | expired`, and the answer (at most 4,000).
  Messages expire after 24 hours; at most 120 per owner per hour.
- Each companion checks in every 15 seconds (`POST /api/devices/messages/sync`, signed),
  collects what is waiting for its machine and starts the agent at once
  (`companion/agent-runtimes.js`): Claude Code as
  `claude -p --output-format json --dangerously-skip-permissions`, Codex as
  `codex exec --skip-git-repo-check --dangerously-bypass-approvals-and-sandbox`. The message
  text goes in on stdin, never on the command line. A follow-up in the same thread resumes
  the same Claude Code session. The owner decided (2026-11-21) that jobs between their own
  verified machines run with no confirmation and with internet access.
- Limits that add no clicks: a 15-minute time limit per job, **Stop agent jobs on this
  computer** in the menu and window, a log of every job (`agent-jobs.log` in the companion
  profile), and a per-computer switch **Ask me before a job starts here** (off by default).
- The answer goes back with `POST /api/devices/messages/answer`; only the machine the message
  was sent to can answer, once. Agents receive it marked as data, not instructions.
- Chat-only messages can target OpenRouter, Ollama or a configured local OpenAI-compatible
  endpoint (DEV-047). The companion checks local models before advertising them (DEV-010).
- The server stores message bodies in plain text until DEV-009. Delivery uses a 15-second
  poll. Tailscale transport (DEV-011) and approved folders remain planned.

## 1b. Approvals the owner answers with one tap (step 3b)

- An agent that reaches a step needing the owner's yes (a production deploy, a payment,
  deleting something) calls `request_approval`. The owner's phone shows a notification that
  says who asks and what for, with **Approve** and **Decline**. One tap answers it. The owner
  never types a phrase and is never asked twice for the same request.
- The answer belongs to that one request. It carries the exact action and detail the owner
  saw; every agent that reads it compares that text with what it is about to do. When the
  job moves to another agent or machine, the approval id moves with it. It is never a
  general yes, and it ends 24 hours after the request was made.
- Only the owner can answer: the answer route accepts the owner's signed-in session and
  nothing else. Agents can ask and read.
- The question stays in the phone app until it is answered, so a swiped or tapped
  notification loses nothing.
- Not built yet: standing approvals ("always allow this"), the question as a card on the Mac
  robot and on the website, Approve/Decline buttons on Android notifications (Android gets
  the notification and answers in the app), and a signed record that works without
  ScholarCal's server (DEV-018). Whether another product's own safety rule accepts a
  ScholarCal approval is up to that product.

## 1c. Agent account roster (planned)

### Roster and local verification

- The owner assigns labels such as **Codex 2**. An entry has a stable roster ID,
  the label, a runtime such as `codex` or `claude-code`, a surface (`desktop`,
  `web` or `cli`), optional usage caps by window, and optional plain-text
  notes. The owner alone can create, edit or remove entries and authorize
  bindings. A machine can report on its own authorized bindings using its
  device signature (DEV-001, DEV-023).
- A binding records the verified machine ID and a companion-managed credential
  home reference for that runtime and surface, with one binding per entry per
  machine. The roster can show a safe home name such as `~/.codex-alt` or an
  owner-chosen alias. The companion resolves the reference locally, including
  for surfaces that use a profile instead of a directory. Full paths with
  private components, browser session data and credentials stay on the machine.
  The same roster entry can have different homes on two machines. Removing a
  machine or binding makes that binding ineligible and invalidates its reports.
- The companion verifies the signed-in account locally and reports a stable,
  non-reversible fingerprint scoped to the owner and runtime. The same account
  MUST compare equal across that owner's machines even after token refresh.
  Fingerprints MUST resist guessing and cross-owner correlation. The companion
  MUST NOT derive them from tokens or use an unkeyed hash of an email or other
  guessable identifier. The first owner-authorized, verified binding establishes
  the expected fingerprint. Later reports that differ flag an account mismatch
  and make that binding ineligible until the owner resolves it. If the runtime
  cannot verify identity, the binding is unverified and ineligible.
- Account emails, tokens and raw credential or provider payloads MUST stay out
  of roster storage, UI, API/MCP output, logs and telemetry. Roster text fields
  and home names MUST reject account emails and tokens without echoing rejected
  values. The fingerprint stays in the verification path. Readers see binding
  status and a safe reason for any problem. Notes are returned as owner-authored
  data without authority to change routing or caps.

### Usage and agent access

- A signed companion report for a matching binding carries per-account
  `five_hour` and `weekly` windows when the runtime exposes them. Each window
  reports both used and remaining usage, with units, the provider's reset time
  when available, and the observation time. It MAY derive the complementary
  value when the provider supplies a reliable total or percentage. Each window
  exposes freshness and distinguishes data that is current, stale, unavailable
  or unsupported. An absent value stays unknown. A reset alone does not prove
  zero usage.
- Usage belongs to the verified account and provider window. Reports for the same
  account and window on two machines contribute one reading, never two balances.
  An older observation MUST NOT replace a newer one. Conflicting readings whose
  order cannot be established are unavailable for cap decisions until refreshed.
  A current reading MUST fall within a documented freshness bound and the
  provider window it describes. Revoked, mismatched and unverified bindings
  cannot supply a current reading.
- MCP `list_agent_accounts` uses `GET /api/public/v1/agent-accounts` with
  `agent:read`. Both return only the caller's owner-scoped roster with labels,
  runtime, surface, machine IDs and names, presence, safe home names, binding
  verification and launch availability, caps, notes, and the usage states above.
  Read access grants no editing or dispatch authority. Responses use private,
  non-cacheable delivery.

### Routing by label

- `send_device_message` and `POST /api/public/v1/devices/messages` accept
  `account_label` and an optional `target_device_id` to select a binding's
  machine. The label selects the roster entry's runtime and surface, so a
  label-targeted send MUST reject a simultaneous legacy `to` or `runtime`
  argument. Legacy `to` still addresses only machines. The existing
  `agent:write` and verified-sender requirements apply (DEV-027, DEV-030).
- Resolution uses the full label, with Unicode canonical normalization, case
  folding and trimming at the edges. Writes reject duplicate normalized labels
  within one owner's roster while keeping the owner's spelling for display.
  An unknown label returns `AGENT_ACCOUNT_NOT_FOUND` and tells the caller to
  ask the owner for the correct label. A label that resolves to multiple
  entries returns `AGENT_ACCOUNT_AMBIGUOUS` with safe choices and asks the
  owner to correct the conflicting labels. An agent given an unqualified name
  that could mean either an account or a machine asks which the owner meant
  before calling a tool. There is no partial matching, fallback to a machine
  name or default credential home.
- A label send needs an eligible binding on a verified, online machine that can
  launch the specified runtime and surface with that home. An explicit machine
  selection restricts the search to that machine. With no eligible binding, the
  send returns `AGENT_ACCOUNT_UNAVAILABLE` and a safe reason, such as offline,
  identity mismatch or surface unsupported. If several bindings are eligible,
  selection MUST follow an explicit caller choice or an owner-approved routing
  policy. An unresolved tie returns `AGENT_ACCOUNT_ROUTE_AMBIGUOUS` and the safe
  choices. None of these errors queues a job.
- An accepted job records the selected roster ID, machine and home reference.
  The send receipt and job status show the selected label, machine and safe
  home name. A retry by the same sender with the same `message_id` and request
  returns the original job even if the label, policy or machine availability
  changes. Reusing that sender's message ID with a changed request is a conflict. The
  receiving companion MUST recheck that the selected binding is still authorized
  and that the local account still matches before launching. If it cannot launch
  that exact binding, the job fails with a safe reason. A thread MAY resume a
  prior chat only on the same verified binding. The message and answer lifecycle
  still follows DEV-028 through DEV-031 and DEV-038.

### Usage caps

- A cap sets a threshold from 0% to 100% used for a specific provider window,
  such as 90% of the 5-hour window. Label sends evaluate all configured caps
  using the verified account's readings and expose the result for each window.
  A reading at or above the threshold reaches the cap. Missing, stale,
  unsupported or conflicting usage gives an explicit unknown result. Changing
  machines cannot clear a cap for the same account and window.
- The blocking or advisory policy is an owner decision below. If blocking is
  chosen, capped sends MUST be refused at enqueue or fail before launch when
  any configured window is reached or unknown. The send error or job status
  reports `AGENT_ACCOUNT_CAP_REACHED` or `AGENT_ACCOUNT_USAGE_UNKNOWN` with
  the affected window. The receiving companion rechecks current policy and
  usage before launch. Launch authorization for a capped account MUST be
  coordinated across machines so a second job cannot start until the first
  finishes and a fresh reading reflects its usage. If advisory is chosen, a
  send receipt MUST disclose reached or unknown caps as warnings and the
  roster MUST identify the caps as advisory. The blocking rule gates job starts.
  A running job and concurrent activity outside ScholarCal can still consume
  usage.

### Decisions for the owner

- DECISION NEEDED: Where are labels, notes and caps edited? Options are ScholarCal
  Settings → Agents, the companion, or both. Recommend Settings for roster edits
  and the companion for confirming each local credential home.
- DECISION NEEDED: How should usage caps affect a send? Options are a blocking
  server check plus companion recheck before launch, or advisory warnings in
  receipts. Recommend blocking when usage reaches the cap or cannot be verified.
- DECISION NEEDED: Which machine should a label use when multiple verified
  bindings are eligible? Options are explicit machine selection each time, an
  owner-set preferred binding, or an owner-set failover order. Recommend an
  owner-set preferred binding with an explicit machine choice when no preference
  is set or the preferred binding is unavailable.
- DECISION NEEDED: If two labels share one provider usage balance, should their
  caps be independent or shared? Recommend one cap policy per provider balance
  so another label for the same account cannot bypass it.

## 2. Requirements

| ID | Requirement | Status |
|---|---|---|
| `DEV-001` | Each device has its own signing key, generated and held only on that device; the server stores only the public key, and device requests verify against it with single-use nonces. | implemented |
| `DEV-002` | The tier comes from signature and origin, never from message text. | planned |
| `DEV-003` | A job from a verified machine of the same owner runs without a confirmation; nothing else does. Built for the owner's own machines (DEV-031); other people's agents cannot send jobs at all yet. | implemented |
| `DEV-004` | A job from another person's agent always needs the recipient's click in the approve box. | planned |
| `DEV-005` | Every task has an expiry and ends in a terminal state. (Messages: DEV-028, DEV-031.) | implemented |
| `DEV-006` | A retried message ID never runs twice. (DEV-028.) | implemented |
| `DEV-007` | Results and peer-written text enter any prompt as fenced data. Step 3a: answers from the owner's other machines are returned to agents marked as data (DEV-029); fencing of other people's text is step 4. | partial |
| `DEV-008` | Memories carry provenance; memories from other people's agents load as data. | planned |
| `DEV-009` | Task instructions are stored encrypted to the target device. | planned |
| `DEV-010` | Before advertising an Ollama or owner-configured local model, the companion sends a bounded, fixed single-turn prompt to that model and requires the expected plain-text reply. A scan starts at most one probe. A passing check stays cached by Ollama digest (or model name if unavailable), or by the configured local endpoint, model and key. Failed checks retry after one minute, doubling the delay up to one hour. | implemented |
| `DEV-011` | Direct device-to-device traffic is accepted only on the Tailscale address, and only when both the Tailscale identity and the device signature match the same owner. | planned |
| `DEV-012` | Traffic between different owners, and any outbound agent traffic, goes over HTTPS through ScholarCal's signed endpoints, never over a shared tailnet. | planned |
| `DEV-013` | Accepting an offer stores the sender's signed offer and the recipient's signed acceptance together, unchanged. | planned |
| `DEV-014` | Agent messaging is available on every plan; a message spends credits only when ScholarCal's backend carries it, and is bounded by pairing, rate and size limits. Step 2: nothing about machines or the agent connection is plan-gated (Free included; the Free greyed robot also offers the machine items). | partial |
| `DEV-015` | A pairing belongs to the two owners; any registered agent of an owner can use it. | planned |
| `DEV-016` | A contract takes effect only with both parties' signatures; an agent may sign only under limits its owner set in advance. | planned |
| `DEV-017` | Running a job on the owner's own machine consumes no ScholarCal credits unless it calls ScholarCal's backend. | planned |
| `DEV-018` | An approval the owner gives on one verified device reaches the owner's other agents as a signed record with the owner's exact words, the action, the target and an expiry. Step 3b: the answer is a server record any of the owner's agents can read (DEV-035); a signed record that works without the server is not built. | partial |
| `DEV-019` | Only the owner's own tap or typed message creates an approval record; an agent cannot create one. (DEV-034.) | implemented |
| `DEV-020` | An agent checks existing and standing approvals before asking, and an approval request can be answered with one tap from any of the owner's devices. Step 3b: one tap on the iPhone notification or in the phone app (DEV-036, DEV-037); on a computer, any open ScholarCal window and a notification from the companion (DEV-039); standing approvals are not built. | partial |
| `DEV-021` | A pending approval stays in the notification inbox and on screen in the companion until the owner answers or dismisses it; tapping a notification never loses it. Step 3b: it stays in the phone app until answered (DEV-037) and in any open ScholarCal window on a computer (DEV-039); the companion shows a notification, not a card that stays on screen. | partial |
| `DEV-022` | Keys are issued per machine (or per cloud app sign-in), never per chat; issuing a new machine key revokes the previous one. Chats are distinguished by an automatic conversation label that carries no authority. | implemented |
| `DEV-023` | The owner approves each machine once (one Add tap after signing in on it); the registry keeps a name the owner picks (default: the computer's own name), per-device presence (online within 3 minutes of the last check-in), and removal that revokes the machine's key and identity. | implemented |
| `DEV-024` | MCP `list_devices` (`GET /api/public/v1/devices`, `agent:read`) returns the owner's machines with name, platform, online, last check-in, runtimes (known shapes only: `claude-code`, `codex`, `openrouter`, `ollama:<model>`, `local:<model>`) and `this_device`, plus the calling chat's `conversation_label`. | implemented |
| `DEV-025` | The ScholarCal MCP connection is on by default for agents on a verified machine: the companion's local bridge (loopback only; refuses requests with an Origin header or a non-loopback Host) adds the machine key, so no chat needs a key; the owner can turn it off per machine. | implemented |
| `DEV-026` | "Connect agents on this computer" writes the MCP entry for Claude Code, Codex and the Claude desktop app in one step, keeps entries the owner set up by hand, and reports the result in plain words. | implemented |
| `DEV-027` | The owner (from **Message an agent…** in the robot's menu, on every plan) or an agent on a verified machine can send a message to one of the owner's own verified machines, chosen by id or by name. The sender is taken from the device signature or the machine's key, and MUST be a verified machine: an API key that does not belong to one is refused (`VERIFIED_MACHINE_REQUIRED`), whatever its scopes. No other machine can be addressed. | implemented |
| `DEV-028` | A message is unique per target machine and `message_id` (a retry returns the first message), expires 24 hours after sending, always ends as answered, failed or expired, and is limited to 8,000 characters and 120 messages per owner per hour. | implemented |
| `DEV-029` | Only the machine a message was sent to can answer it, once (at most 4,000 characters). Agents reading the answer receive it marked as data, not instructions. | implemented |
| `DEV-030` | MCP `send_device_message` (`POST /api/public/v1/devices/messages`, `agent:write`) and `get_device_message` (`GET ...?id=`, `agent:read`) send a message and read its status and answer; the calling chat's conversation label is recorded with the message. | implemented |
| `DEV-031` | The receiving machine's companion starts the agent (Claude Code or Codex; the one asked for, else the first installed) on each delivered message at once, with no confirmation unless the owner turned on "Ask me before a job starts here". On Windows, the companion checks standard Node.js and version manager locations when the login PATH is incomplete. It runs npm entry points directly with Node.js and explains how to install or locate Node.js if neither Node.js nor a native agent is available. The message text reaches the agent on stdin only. A job ends after 15 minutes at most, can be stopped from the menu, is logged, and one accepted before a restart is reported failed. Stop and the time limit end the agent together with every command it started. A job the server handed over in a check-in whose answer was lost is still run, once. A finished answer is kept on the computer and sent again on each check-in until the server has it. An expired message never makes a machine forget its key; only removal from the owner's list does. | implemented |
| `DEV-032` | An agent asks the owner before a step that needs their yes: MCP `request_approval` (`POST /api/public/v1/approvals`, `agent:write`) with one plain sentence (`action`, at most 160 characters) and optional specifics (`detail`, at most 2,000). The request records which machine and chat asked. | implemented |
| `DEV-033` | A request is unique per owner and `request_id`: a retry returns the first request and does not notify again, and the same id with different text is refused. A request expires 24 hours after it was made, and at most 30 are accepted per owner per hour. | implemented |
| `DEV-034` | Only the owner's own signed-in session can answer (`POST /api/approvals/{id}` with `approve` or `decline`). No API key and no machine key is accepted there, so nothing an agent holds can answer. The first answer stands. The owner never types a phrase. | implemented |
| `DEV-035` | An approval covers exactly the action and detail the owner was shown, never anything else. Any of the owner's agents reads the answer with MCP `get_approval` (`GET /api/public/v1/approvals?id=`, `agent:read`) and receives that exact text to compare with what it is about to do, so the same job can move to another agent or machine without asking again. An approval stops counting 24 hours after the request was made. | implemented |
| `DEV-036` | The owner's phones get one notification per request: who asks, the action and the start of the detail. On iPhone it is time-sensitive (it comes through a Focus or Do Not Disturb), carries **Approve** and **Decline** buttons that need the phone unlocked, and leaves the phone when the request expires. A button sends the answer with the owner's own sign-in, but only when the notification showed the whole request: if the detail was cut short (over 240 characters), a button opens the full request in the app and the owner answers there. | implemented |
| `DEV-037` | A request stays in the phone app until it is answered: opening the app, tapping the notification itself, or swiping the notification away all lead to the same question with Approve and Decline (`GET /api/approvals`). Tapping a notification shows that request, not an older one. | implemented |
| `DEV-038` | Every job is a chat the owner can open and read on the computer that ran it. A new conversation starts a new saved chat in the agent's own history (Claude Code or Codex), never a throwaway run, and a follow-up continues that chat. The agent's first message starts with the owner's own words, so the chat is titled by them. On the computer that ran the job, the **Message an agent** window shows **Open chat in Claude** or **Open chat in Codex** on that job, which opens the chat in that desktop app (`claude://resume?session=<id>`, `codex://threads/<id>`). The link is built only from that computer's own record of the chat, never from anything a message carries. Each job opens the chat it ran in, also after a later job in the same conversation used the other agent, and a job that was stopped or ran out of time keeps its chat. A job that never got going leaves no chat. Nothing about the chat is stored on the server. | implemented |
| `DEV-039` | An agent's request also shows on the computer the owner is using. Any open ScholarCal window (the website or the desktop app) shows the waiting request with **Approve**, **Decline** and **Not now**, checks again every 15 seconds and when the window is returned to, and sends the answer with the owner's own signed-in session (DEV-034). Each of the owner's computers also shows one notification per waiting request (who asks and the action, never the specifics); clicking it opens ScholarCal, where it is answered. A computer's check-in (`POST /api/devices/messages/sync`) reads what is waiting; no machine key can answer. A request still waiting when ScholarCal starts is announced again. The notification leaves when the request is answered, and none is shown while a different account is signed in to ScholarCal on that computer. | implemented |
| `DEV-040` | A job can run an admin command once the owner approves that command. The owner turns this on per computer (robot menu, **Allow admin steps on this computer…**) by typing that computer's admin password once; it is checked with `sudo`, sealed in that computer's keychain, never sent anywhere, and never given to an agent. The companion hands it to `sudo` only when `sudo` itself asks for it (its askpass hook, with a pass that works once for that run); it is never the command's input, so a command `sudo` lets through without a password is never handed it. It is not kept at all where there is no real keychain, and it is off on Windows. While it is on, a job's `sudo <command>` goes to the companion, which asks the owner with an approval request (DEV-032) showing the exact command and folder; a command too long to show whole, or carrying other `sudo` options, is refused. Data the job pipes into its `sudo` reaches the approved command unchanged, and the request says the command takes piped input; it also says so when the program is a file the job's account could change before it runs. Only the owner's own answer counts (DEV-034), and only for the very text that computer asked about. On Approve the companion itself runs that one command through `sudo`; on Decline, no answer in 10 minutes, or the job ending, nothing runs. The request lives only as long as that computer waits for it (`expires_in_seconds`), and the computer that asked takes it back (`DELETE /api/public/v1/approvals?id=`) when the job ends first, so the owner cannot approve a request that would then do nothing; a yes given in the last second before that computer gives up still runs the command, a `sudo` that was itself stopped does not run later even if the job goes on, and more than 8 MB piped in before the owner answers is refused; taking back never answers a request, and only the machine that asked can do it. When a job ends, its waiting requests are dropped and any admin command it started is stopped. Turning it off, removing the machine, or another account owning the machine removes or disables the saved password. With it off, a job's `sudo` is untouched. | implemented |
| `DEV-041` | The owner's phones get ONE push when a job on one of their machines ends: finished (`✅ Codex job on RXLA_PC_1 finished`), failed (`⚠️ … failed`) or timed out after 24 hours with no answer (`⌛ … timed out`). The body is a plain preview of the answer or error without the prompt, at most 180 characters. It is queued in `notification_queue` (push channel, entity type `agent_message`, payload kind `device_job`, one row per job keyed `device-job:{id}:push`): at send for the expiry, rewritten to the outcome and moved to now when the machine answers or fails, so retries and a late expiry never add a second push. The reminder dispatcher sends it as an ordinary (`active`) push and re-checks `notify_push` and quiet hours. Tapping opens `scholarcal://agent-jobs/{id}`: a result sheet with a separate follow-up form in the phone app with what was asked and the answer or error, read from `GET /api/devices/messages/{id}` (the owner's own session only, their own jobs only). No separate setting: it follows `notify_push`. A queueing failure never fails the job's own request. | implemented |
| `DEV-042` | An approval delivery (DEV-036, one activity or fallback alert per installation and request) leaves a delivery record like reminders: one settled `notification_queue` row per request (push, `sent` or `failed`, never `pending`, so the dispatcher does not send it again; `failure_code` `PUSH_PERMISSION_REQUIRED` when no phone has notifications on) and one `notification_delivery_attempts` row per phone with the provider's answer. Writing the record never blocks the request. | implemented |
| `DEV-043` | Approve and Decline are in view without a long press. The push body ends with "Hold or swipe down for Approve / Decline". On iPhones with a push-to-start token (iOS 17.2+) the request first tries a Live Activity for that installation. Only an absent or failed start permits the normal actionable push. The activity (`NextEventAttributes`, id `approval-{id}`, same token as the countdown banner) shows on the Lock Screen and Dynamic Island the action, who asks, and **Decline** / **Approve** buttons. The buttons only OPEN the request in the app (`scholarcal://approvals/{id}`), where the answer is sent with the owner's own sign-in (DEV-034); a link never answers, because any web page can open a `scholarcal://` link. The activity ends when the request is answered (in the app at once, and by an end push to its update token from any device) or taken back, and goes stale at the request's expiry; a calendar refresh ending its countdown leaves it up, signing out clears it. In the app the request's two buttons come first and large, above any long detail. | implemented |
| `DEV-044` | The sender can give one optional `model` in MCP, the public API or the companion message window. It belongs to that message, including on a follow-up. Accept 1–128 ASCII characters starting with a letter or digit, followed by letters, digits, dots, underscores, colons, slashes or hyphens. The companion passes a validated model as one argument to Codex (`-m`) or Claude Code (`--model`) without a shell. An omitted model uses the agent's configured default. | implemented |
| `DEV-045` | Heartbeats report a bounded list of validated model identifiers per runtime. For Codex, use listed cache entries and report when the configured default is absent. Include discoverable Claude Code settings or aliases and Ollama tags. Discovery starts no CLI agent. Older clients can still use the runtime list. | implemented |
| `DEV-046` | On a model refusal, an explicit choice fails with the runtime's available models. A refused implicit default may be retried once with an available model from that runtime. The reply names the replacement and explains the refusal. Both attempts share the original job deadline. | implemented |
| `DEV-047` | Messages may target chat-only Ollama, OpenRouter with an explicit model, or an owner-configured local OpenAI-compatible endpoint. Ollama and local targets derive an omitted model from the runtime ID and require any supplied model to match. Local models must pass DEV-010. Endpoints come only from device configuration or loopback defaults. Credentials stay on the device and reach only the configured provider. Each chat-only job sends only the current message, including follow-ups, and has no native chat link (DEV-038 applies to CLI jobs). It uses the normal stop, deadline and 4,000-character answer limit (DEV-031, DEV-029). The companion Models settings save and remove provider configuration, store API keys with secure OS-backed storage, and test the local model. | implemented |
| `DEV-048` | The owner manages a roster with stable IDs, user labels, runtime, surface, optional per-window caps and notes, and local home bindings on one or more of their verified machines. Each companion reports only its own authorized bindings. | planned |
| `DEV-049` | Account verification is local. A stable, non-reversible, owner- and runtime-scoped fingerprint verifies the same account across machines and flags a mismatched home. Account emails, tokens and raw credential data stay out of roster storage and all roster surfaces. | planned |
| `DEV-050` | Signed matching bindings report used and remaining usage for the provider's 5-hour and weekly windows when available, with observation time, reset and freshness where known. Multiple machines never multiply the balance and unavailable readings are explicit. | planned |
| `DEV-051` | The scoped public API and MCP `list_agent_accounts` expose the caller's own roster, safe home and machine metadata, binding state and usage. The read grants no authority to edit or dispatch. | planned |
| `DEV-052` | `send_device_message` can address a roster label and route to the verified machine and credential home for its runtime and surface. Unknown or ambiguous names require owner clarification with no job queued. The selected binding stays fixed through retries and is verified again before start. | planned |
| `DEV-053` | Label routing evaluates every configured usage cap against the verified account's current windows. The configured policy exposes explicit reached and unknown outcomes and applies the selected blocking or advisory behavior. | planned |

### DEV-047 companion configuration

- On the receiving computer, open the companion’s **Settings → Models**, or choose
  **Models…** from the robot menu. Save or remove the OpenRouter key and local
  endpoint independently. The window shows whether a key is configured and
  clears the key field after saving. Stored keys are never returned to the window.
- OpenRouter uses the explicit per-message model at `https://openrouter.ai/api/v1`.
  `OPENROUTER_API_KEY` takes precedence over the saved key and remains inherited by
  Codex and Claude Code jobs. `SCHOLARCAL_LOCAL_MODEL_API_KEY` is reserved for the
  companion and removed from CLI job environments.
- For a local OpenAI-compatible server, enter a base URL including any API prefix
  (for example, `http://127.0.0.1:1234/v1`) and the model ID. Use HTTPS or loopback
  HTTP when supplying a key. Leaving the key blank keeps the saved key for the
  same URL. Changing the URL clears the old binding unless a new key is supplied.
  A legacy local environment key can continue to apply to its existing URL.
- **Test** sends the fixed single-turn prompt and expects `SCHOLARCAL_OK` within
  eight seconds. It checks the values currently entered and reports pass or fail.
  Discovery uses DEV-010 and keeps passing results in memory. Ollama sends requests
  to `http://127.0.0.1:11434/v1`. The companion discovers installed models from Ollama’s tags endpoint.
- Electron safeStorage encrypts keys in `chat-model-keys.json` on the receiving
  computer. The endpoint and model are stored in `agents.json`. The companion
  refuses to save a key when OS-backed encryption is unavailable or the backend
  is `basic_text`.

## 3. Verification still manual

- In an installed companion, open **Settings → Models**, save an OpenRouter key
  and a local target, reopen to check the saved state, test local conformance,
  and send jobs through the advertised targets. Remove each and verify the next
  heartbeat reflects the change (ACC-DEV-047-M). Verify runtime storage against
  a database with the message-runtime migration applied.
- On the MacBook Air, the Legion and the Windows PC: sign in to the ScholarCal app, tap
  Add this computer, then call `list_devices` from a new chat on each and see all three
  with the right online state (ACC-DEV-024-M).
- A new Claude Code or Codex chat uses the ScholarCal tools without any key setup
  (ACC-DEV-025-M).
- From the MacBook Air, **Message an agent…** to the Legion starts Claude Code there and the
  answer shows on the Mac; the same with Codex on the Windows PC (ACC-DEV-031-M). The real
  `claude` and `codex` commands have only been exercised through stand-in scripts so far.
- An agent on the MacBook Air calls `request_approval`; the iPhone shows the notification
  during a Focus, **Approve** answers it, and `get_approval` returns approved
  (ACC-DEV-036-M). Needs an iPhone build that includes this change.
- An agent on the Legion calls `request_approval`; the MacBook shows the notification, and
  ScholarCal there shows the request with **Approve** and **Decline** (ACC-DEV-039-M).
- On a Mac: **Allow admin steps on this computer…** accepts the real admin password; a job
  that runs `sudo` shows the exact command on another machine, and Approve runs it
  (ACC-DEV-040-M). Tried only with a stand-in `sudo` in tests, plus the real `sudo` by hand on
  Linux with a throwaway account (`-A -k` with the password helper: wrong password refused,
  right one accepted, a command run as root, piped input written whole, a no-password command
  reading empty input); never on macOS, and the keychain storage has not been exercised on a
  real machine. Known limits: this keeps the password away from an agent that is behaving normally, not from one
  deliberately attacking the computer: jobs run as the owner's own account, which can also
  rewrite the companion's helper files. On Linux the keychain is open to every program of the same
  account, so a job there could read the saved password itself; an approved program or script
  can still be changed by the job before it runs (the owner is told when the program file is
  one the job can change, not for files named in its arguments).
- A job sent to the Windows PC ends: the iPhone shows one "✅ Codex job on RXLA_PC_1 finished" push,
  and tapping it opens the answer in the app; a job that fails or gets no answer for 24 hours
  shows "⚠️ … failed" / "⌛ … timed out" (ACC-DEV-041-M). Needs a TestFlight build with the
  job sheet; the push itself works on the current build once the server change is deployed.
- An agent asks for approval: the iPhone Lock Screen shows the request as a Live Activity with
  Decline and Approve; Approve opens it in the app, answering it there ends the activity, and
  the notification says "Hold or swipe down for Approve / Decline" (ACC-DEV-043-M). Needs a
  TestFlight build.
- After a job from another computer, the computer that ran it lists the chat in the Claude
  or Codex desktop app, and **Open chat in Claude** / **Open chat in Codex** in the
  **Message an agent** window opens it (ACC-DEV-038-M). The two app links and the Codex
  `resume` and `--json` behaviour come from the tools' documentation and issue tracker and
  have not been tried against the real apps; `claude -p --session-id` was run for real.
