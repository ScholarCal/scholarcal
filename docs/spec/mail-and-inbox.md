# Mail and Inbox Automation Specification

**Parent:** [ScholarCal Platform Master Specification](./MASTER_SPEC.md)
**Status:** Target, normative
**Normative language:** RFC 2119 (**MUST**, **MUST NOT**, **SHOULD**, **MAY**)

This module covers the email surfaces that mutate or read a user's mailbox: the Email Tasks
menu (clean inbox, mark read, delete junk, custom rules), assistant-drafted email, and the
automation contracts that execute them. It exists because the July 2026 testing reports
exercised these features while no normative contract governed them.

## 1. User-visible behavior

- Preset tasks: "Clean inbox (archive read mail)", "Mark everything as read",
  "Delete junk & promotions", plus a free-text custom task.
- The assistant can draft an email from conversation and offer explicit "Send via …" /
  "Save … draft" actions per connected provider.
- Every run ends in one of: a truthful outcome summary, an actionable blocker
  (missing provider, missing scope, unsupported intent), or an awaiting-confirmation
  state the user can approve or reject in place.

## 2. Intent drafting

| ID | Requirement |
|---|---|
| `MAIL-001` | All mailbox mutation and read paths MUST execute through typed automation contracts (`gmail.clean`, `inbox.clean`, `gmail.read`, `gmail.send`, `email.send`) validated by deterministic schema and policy before execution (`SYS-003`). Free-text prompts are parsed by deterministic rules, not by an LLM with write authority. |
| `MAIL-002` | An unsupported or under-specified prompt MUST surface the concrete blocker (unsupported intent, missing recipient, plan upgrade). It MUST NOT be presented as a provider-selection question when no provider choice would unblock it. |
| `MAIL-003` | Mark-as-read phrasing ("mark everything as read", "mark all inbox email as read") and sender-scoped read rules ("read all emails from `x@y`") MUST draft a `mark_read`-only cleanup step. A send/reply intent in the same prompt takes precedence and MUST NOT be downgraded to a cleanup. |
| `MAIL-004` | Deterministic query mapping MUST include: junk/spam → the provider spam folder (`in:spam`); promotions/newsletters/social → the matching inbox categories; sender rules → `from:<address>`; a bare mark-read task → unread inbox mail. Sender addresses are matched literally and lower-cased; the executed query MUST be recorded on the run. |

## 3. Provider selection and scopes

| ID | Requirement |
|---|---|
| `MAIL-005` | When an intent requires an inbox and the provider is ambiguous, the system MUST offer the user's active mail providers as selectable options. With exactly one active provider it MAY auto-select it. With none it MUST return connect guidance, never an unanswerable question. |
| `MAIL-006` | Mail scopes are least-privilege buckets (read, modify, send) granted separately from calendar scopes (`SEC-003`). A scope-missing failure MUST name the missing permission and present a direct reconnect affordance that requests only the needed bucket. |

## 4. Risk, confirmation, and execution

| ID | Requirement |
|---|---|
| `MAIL-007` | Trash/delete actions are HIGH risk and MUST stop at a server-side confirmation gate (`SYS-008`). The launching surface MUST render approve/reject controls bound to that gate; a client-side dialog alone satisfies nothing. Approval MUST resume execution through a durable dispatcher (managed workflow engine when configured, otherwise the local service dispatcher); rejection cancels the run with an explicit outcome. |
| `MAIL-008` | Archive and trash execution MUST respect protection rules: important/starred/primary-category mail and high-priority classifications are kept, and kept items are reported. A `mark_read`-only run is non-destructive and MUST apply to every matched message without protection-based skips. |
| `MAIL-009` | Destructive mutations MUST be verified post-action against the provider (e.g. thread present in trash) before they are counted. Every run MUST append an execution audit with per-item decisions (`SYS-002`, `SEC-006`). Tier-based mutation caps apply and cap-skips are reported. |

## 5. Truthful outcomes

| ID | Requirement |
|---|---|
| `MAIL-010` | Run summaries MUST be derived from verified provider mutations (counts archived / marked read / trashed / kept). "No matching emails needed updates" is permitted only when the executed query matched nothing or every match was already in the requested state (`SYS-004`). |
| `MAIL-011` | An adapter MUST NOT report a provider mailbox change when only ScholarCal's local inbox mirror changed. Until a Microsoft Graph mail write adapter exists, Outlook cleanup runs operate on the local mirror only and every Outlook outcome message MUST disclose that boundary. Target state is Graph adapter parity with `MAIL-008`–`MAIL-010`. |
| `MAIL-016` | Every Email task (archive read mail, mark all read, delete junk, custom cleanup) reads and modifies the inbox, so the tasks are an inbox-beta surface (`SEC-009`): they MUST NOT appear in the main sidebar and are offered only as "Inbox (beta)" in Settings → Integrations, rendered only when `capabilities.inboxBeta` is true. The automation routes behind them are unchanged. |

## 6. Assistant email drafting and sending

| ID | Requirement |
|---|---|
| `MAIL-012` | Assistant-drafted email is returned for explicit user action and MUST NOT be auto-sent. Send and save-draft actions are offered only for connected providers, and a missing send scope follows `MAIL-006`. |
| `MAIL-013` | Draft signatures MUST resolve the sender's real display name (profile metadata, then provider identity, then email local-part). A literal placeholder such as "[Your name]" MUST NOT be sent. |
| `MAIL-014` | A sent email produces a durable sent-mail record; success language follows the receipt rule (`SYS-004`). Mail delivery is never proof that a calendar event or booking exists (master spec §8). |

## 7. Scheduled one-shot messages

| ID | Requirement |
|---|---|
| `MAIL-015` | A scheduled one-shot send ("email X at time T") is created by an explicit, fully-specified owner instruction (recipients, content, instant); that creation is the `SYS-008` confirmation and the fired run MUST NOT strand awaiting a second approval. The message fires exactly once when the scheduled sweep passes `run_at` (idempotent per automation), then the schedule retires so it can never re-fire. The creating surface MUST disclose the sweep-cadence delivery tolerance, and cancellation MUST be available until the run fires — afterwards the API states that it already fired. Delivery still requires a connected provider with send scope at fire time; a fire-time failure is reported on the run, never as sent. |

## 8. Out of scope

Email/SMS reminder delivery remains governed by `NTF-001` (deferred from MVP). Inbound mail
parsing into calendar events is not specified here and MUST NOT ship without its own module.
