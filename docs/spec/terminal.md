# ScholarCal in the terminal

**Planned.** Nothing here is built. The owner asked for a ScholarCal terminal app that uses TypeScript, shell and Rust, and for better API docs (2026-12-22). The working name of the command is `scholar`.

## What we have

| Piece | State |
|---|---|
| Public REST API, 45 documented paths (`docs/api/scholarcal-openapi.yaml`) | Live |
| Hosted MCP at `/api/mcp` | Live |
| `@scholarcal/mcp` 0.2.0 (MCP over stdio) | On npm. Same tools as the hosted version on 2026-12-22. |
| `scholarcal-desktop` (install and update the desktop app) | In this repo, not on npm |
| ScholarCal Control (Python menu: connect, today, next 7 days, book with a conflict check) | The owner's separate private project. Its features inform this plan. Its code is not copied. |
| `@scholarcal/sdk`, `@scholarcal/agent-sdk`, a Python SDK | Not published. `/docs/sdk` now says so. |

## One tool, three languages

Each language does the part it suits. None of them repeats another's work.

| Language | Part | Why |
|---|---|---|
| **Rust** | The `scholar` program: full-screen view and one-line commands | Starts fast, and people install one file with no runtime |
| **TypeScript** | An API client generated from the OpenAPI file, which can become the real `@scholarcal/sdk` | The API and website are TypeScript, so the types stay in step |
| **Shell** | Installer, tab completion, and a prompt snippet that shows the next event | This is what people already script with |

The OpenAPI file is the contract. The Rust types and the TypeScript client are both generated from it, and CI fails if either is out of date.

## What it does

```text
scholar                     full-screen week, agenda and assistant
scholar login               save an API key in the system keychain
scholar today | week        events, one per line
scholar next                the next event, short enough for a prompt
scholar free --for 90m      open times this week
scholar add "Lab" tue 2pm   book it, after showing any conflict
scholar ask "..."           plan with the assistant
scholar note "..."          write a note
scholar send <computer>     start a job for the agent on your own machine
```

| Command | API |
|---|---|
| `today`, `week`, `next` | `GET /api/public/v1/events` |
| `free` | `GET /api/public/v1/calendar/availability`, `GET /api/public/v1/context` |
| `add` | `POST /api/public/v1/events`, which answers 409 with the conflicting events |
| `ask` | `POST /api/public/v1/assistant/schedule`, and undo |
| `note` | `POST /api/public/v1/notes` |
| `send` | `GET /api/public/v1/devices`, `POST /api/public/v1/devices/messages`. Needs a verified machine, so it goes through the desktop companion. |

## Requirements

| ID | Requirement |
|---|---|
| `TRM-001` | `scholar` MUST use only the documented public API with the owner's scoped key. It MUST NOT read the database or private routes. |
| `TRM-002` | Keys MUST be stored in the system keychain, or read from `SCHOLARCAL_API_KEY`. They MUST NOT appear in arguments, shell history, logs or error messages, and MUST be sent only to the configured ScholarCal origin. |
| `TRM-003` | Viewing MUST work with an `agent:read` key. Without `agent:write`, commands that change data MUST stop before the request and say which scope is missing. |
| `TRM-004` | `add` MUST show conflicts and ask before booking over them. It MUST ask nothing when `--yes` is passed, and MUST NOT book over a conflict without `--force`. Retries MUST reuse one idempotency key. |
| `TRM-005` | Every one-line command MUST support `--json` with a documented shape, send errors to standard error and use stable exit codes. |
| `TRM-006` | The full-screen view MUST work with the keyboard alone, at 80×24, without color, and with a screen reader through the one-line commands. |
| `TRM-007` | Event titles and other text from the server MUST have terminal control characters removed before display. |
| `TRM-008` | Rust types and the TypeScript client MUST be generated from the OpenAPI file, with a CI check for drift. |
| `TRM-009` | Releases MUST cover macOS, Windows and Linux with checksums. The shell installer MUST verify the checksum before installing. |
| `TRM-010` | The docs MUST NOT tell people to install a package that isn't published. A test MUST cover the pages that show install commands. |
| `TRM-011` | A demo mode MUST show invented events without an account. |

## API and docs work this needs

1. **Name every operation.** Older paths have no `operationId`, so generated clients would get poor method names.
2. **Add `GET /api/public/v1/me`.** Return the key's scopes, plan and time zone. `login` and `TRM-003` need one cheap call for this.
3. **Send standard rate-limit headers**, so tools can wait the right time.
4. **Add examples** for each path in curl, TypeScript and `scholar`, checked in CI.
5. **Publish a current `@scholarcal/mcp`** with the newer hosted tools, such as asking a contact for a meeting.

## Order

| Phase | Result | Done when |
|---|---|---|
| 1 | Docs tell the truth. Operation names and `/me`. | A generated TypeScript client passes against the real API |
| 2 | `scholar login`, `today`, `week`, `next`, `add`, `--json`, demo mode | The owner uses it for a week on the Mac and the PC |
| 3 | Full-screen view, `ask`, `note`, `free` | It passes the 80×24, no-color and keyboard checks |
| 4 | Installer, completions, Homebrew, first public release | A clean machine installs it in one command |
| 5 | `send` through the companion. Browser sign-in once [MCP OAuth](./mcp-oauth.md) is live. | Works between two of the owner's computers |

## Decisions needed (owner)

1. **Where it lives.** Recommended: a `scholar` folder in the public `ScholarCal/scholarcal` repository, where people can contribute.
2. **License.** Recommended: MIT, like the MCP package, so others can build on it. The app itself is AGPL.
3. **Name.** `scholar` is short, but that name is taken on npm. Homebrew and direct downloads don't depend on npm. The fallback is `scholarcal`.
4. **SDK.** Recommended: publish the generated client as `@scholarcal/sdk` in phase 1, then update `/docs/sdk` to match what it really does.
