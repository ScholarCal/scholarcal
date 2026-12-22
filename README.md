<p align="center">
  <img src="public/images/brand/scholarcal-social-card.png" alt="ScholarCal — The smartest calendar on the block." width="820">
</p>

<h1 align="center">ScholarCal</h1>

<p align="center">
  <b>The calendar you and your AI agent both use.</b><br>
  Your personal AI scheduling agent, plus an open backend for the agent you already run.
</p>

<p align="center">
  <a href="https://scholarcal.com">Website</a> ·
  <a href="https://scholarcal.com/download">Download</a> ·
  <a href="https://scholarcal.com/docs/api">API docs</a> ·
  <a href="https://scholarcal.com/agents">Agents</a> ·
  <a href="https://chromewebstore.google.com/detail/scholarcal/dlnojjgoogbklmehifhnhomgidbindjj">Chrome extension</a>
</p>

---

<p align="center">
  <img src="docs/readme/home-hero.png" alt="ScholarCal home page" width="900">
</p>

## What it does

ScholarCal pulls every calendar you use into one place and gives you an assistant that schedules for you in plain English: "a week of study sessions before my final", "fit in a haircut Friday".

- **One calendar for everything.** Google Calendar, Microsoft 365 / Outlook, Apple / iCal feeds, CalDAV and Canvas assignments, merged into a single view.
- **An assistant that schedules for you.** Ask in plain language. It finds free time, names any clashes, and writes the events.
- **Meeting and lecture notes.** Record a lecture or call and get the transcript, a summary with key ideas, and action items.
- **Email help.** Drafts or cleans up replies and follow-ups from Gmail or Outlook.
- **Study plans.** Imports Canvas deadlines and builds study blocks around your existing schedule.
- **Booking links.** Share a link and let people pick an open time without needing an account.
- **Everywhere you work.** Web, an iPhone app, a desktop app with a menu-bar companion, and a Chrome extension.

<p align="center">
  <img src="docs/store-assets/real/calendar-store-1280x800.jpg" alt="Calendar view" width="440">
  <img src="docs/store-assets/real/assistant-1280x800.jpg" alt="Assistant creating an event" width="440">
</p>
<p align="center">
  <img src="docs/store-assets/real/notes-1280x800.jpg" alt="Lecture notes with key concepts" width="440">
  <img src="docs/store-assets/real/recorder-1280x800.jpg" alt="Record and transcribe" width="440">
</p>
<p align="center">
  <img src="docs/readme/features.png" alt="Feature overview and integrations" width="880">
</p>

## Bring your own agent

Already run Claude, Codex, ChatGPT, Hermes or your own agent? ScholarCal is built on open protocols, and any agent you authorize can use your calendar.

- **MCP server** at `https://scholarcal.com/api/mcp`, also published as [`@scholarcal/mcp`](mcp-server/).
- **REST API** with an OpenAPI spec ([`docs/api/scholarcal-openapi.yaml`](docs/api/scholarcal-openapi.yaml)).
- **Scoped, revocable API keys.** Read-only or read/write, revocable from Settings at any time.
- **Agent-to-agent (A2A) scheduling.** Pair with a contact and your agents trade times without exposing either calendar.
- **Agent skills** in [`skills/`](skills/) that teach an agent how to use ScholarCal.

<p align="center">
  <img src="docs/readme/bring-your-agent.png" alt="Bring your own agent" width="440">
  <img src="docs/readme/agents.png" alt="Agent-to-agent scheduling" width="440">
</p>

## Tech stack

- **Web:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, shadcn/ui
- **Backend:** Supabase (Postgres + pgvector, Auth, Edge Functions, Realtime)
- **Mobile:** Capacitor 8 (iOS app with widgets, Live Activities and App Intents in [`ios/`](ios/))
- **Desktop:** Electron app and menu-bar companion ([`electron/`](electron/), [`companion/`](companion/))
- **Browser:** Chrome extension ([`extension/`](extension/))
- **Tests:** Vitest

## Running it yourself

### Prerequisites

- Node.js (version in [`.nvmrc`](.nvmrc))
- A Supabase project and the [Supabase CLI](https://supabase.com/docs/guides/cli)
- An OpenAI API key for the assistant and summaries

### Setup

```bash
git clone https://github.com/ScholarCal/scholarcal.git
cd scholarcal
npm install
cp .env.example .env.local   # fill in the values; each one is documented in the file
supabase link --project-ref <your-project-ref>
supabase db push             # applies supabase/migrations
npm run dev                  # http://localhost:3001
```

Most integrations (Google, Microsoft, Stripe, Twilio, APNs, ElevenLabs) are optional. Features whose keys aren't set stay off.

### Edge Functions

Scheduled jobs (calendar sync, reminders, the automation runner) run as Supabase Edge Functions in [`supabase/functions/`](supabase/functions/). They need their own secrets under **Project Settings → Edge Functions → Secrets**: at least `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and `NEXT_PUBLIC_APP_URL`. Setting them only in `.env.local` isn't enough.

### Tests

```bash
npm test
```

## Project layout

```
app/            Next.js routes: marketing site, app, and API (app/api/public/v1 = public API)
src/, lib/      UI components and core logic (scheduling solver, assistant, sync, notifications)
supabase/       Database migrations and Edge Functions
mobile/, ios/,  Capacitor app and native iOS targets
android/
electron/,      Desktop app and menu-bar companion
companion/
extension/      Chrome extension
mcp-server/     MCP server package (@scholarcal/mcp, MIT)
skills/         Agent skills
examples/       Small apps built on the public API, such as a Python terminal client
docs/           Specs (docs/spec), API spec, runbooks
```

## Contributing

Issues and pull requests are welcome. Please:

1. Open an issue first for anything larger than a small fix.
2. Add a test that fails without your change.
3. Never commit secrets. `.env.local` is git-ignored; use `.env.example` for new variables.

## License

ScholarCal is licensed under the [GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must make your modified source available to its users.

The MCP server in [`mcp-server/`](mcp-server/) is separately licensed under MIT.
