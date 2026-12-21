# ScholarCal Browser Extension

Chrome extension that brings the ScholarCal workspace to any browser tab and
adds a focused calendar adapter to Canvas LMS.

## Features

- **Canvas Calendar Embed**: See a readable ScholarCal week directly above the Canvas calendar, with lightweight markers in Canvas day cells
- **Portable Calendar**: Review today and the coming week from any page
- **Connected Calendar Control**: Sync Google, Microsoft, and Canvas calendars; choose which calendars appear
- **Writable Calendar Targets**: Create an event in ScholarCal or directly in a writable Google/Microsoft calendar
- **AI Assistant**: Schedule and plan from the side panel, including confirmation cards
- **Plan-aware Usage**: Show typed weekly-limit cards for notes, meeting recording/transcription, and AI scheduling, with a safe handoff to ScholarCal pricing
- **Lecture Recorder**: User-started microphone/shared-tab capture with chunked transcription and meeting artifacts
- **Notes Workspace**: Browse all notes in a scrollable card, read notes inside the panel, create plain-text notes, and import pasted notes/transcripts
- **Portable Workspace Launcher**: Open the same side-panel workspace from Canvas without duplicating ScholarCal UI inside the host page
- **Assignment Quick Actions**: One-click "Schedule study time" button on Canvas assignment pages

## Development

### Load as Unpacked Extension

1. Open Chrome → `chrome://extensions/`
2. Enable "Developer mode" (top-right toggle)
3. Click "Load unpacked" → select the `extension/` directory
4. The ScholarCal icon will appear in your toolbar
5. Refresh any Canvas tabs that were already open so Chrome injects the newly loaded content script

### Auth Setup

1. Click the extension icon → "Sign in with ScholarCal"
2. This opens ScholarCal's sign-in page
3. After signing in, you're redirected to `/auth/extension-callback` which securely passes your session to the extension
4. The extension is now authenticated and will start fetching your events

### Backend Requirements

The extension communicates with these ScholarCal API endpoints:
- `GET /api/unified/events` — fetch unified events (Bearer token auth)
- `POST /api/assistant/schedule` — AI scheduling
- `POST /api/assistant/confirm` — confirm proposed events
- `POST /api/events` — create events directly
- `GET /api/unified/calendars` — list provider calendars and write capability
- `POST /api/integrations/calendars/events` — create on a selected Google/Microsoft calendar
- `GET|POST /api/study/*` — load and update study tracking
- `POST /api/meetings/*` — record, transcribe, stop, and process a lecture
- `GET|POST /api/notes` — list and create first-class ScholarCal notes
- `POST /api/notes/import` — save an explicitly confirmed BetterCampus/other-app import and return its first-class `note_id`
- `GET /auth/extension-callback` — auth token handoff

Quota-consuming endpoints return HTTP 429 with
`code: "USAGE_LIMIT_REACHED"`, the gated `feature`, current tier and usage,
limit, remaining allowance, and `resetAt`. The side panel treats this typed
response differently from a transient 429. Its upgrade button sends an
allowlisted worker action that opens ScholarCal's first-party pricing page; no
checkout code or payment-provider permission is bundled in the extension.

Make sure the ScholarCal backend is running (`npm run dev` on port 3001).

### Environment

Production accepts either `scholarcal.com` or `https://scholarcal.com` in
`SCHOLARCAL_BASE_INPUT` in `background.js`; both normalize to the canonical
`https://scholarcal.com` origin. Do not configure `http://scholarcal.com`: the
normalizer upgrades it to HTTPS so an HTTP redirect cannot drop the bearer
credential. For an unpacked local build, use `http://localhost:3001` (or
`http://127.0.0.1:3001`); the popup and side panel receive that same normalized
base URL from the worker. After changing it, click **Reload** for ScholarCal on
`chrome://extensions` and reopen the side panel. Configure
`SCHOLARCAL_CHROME_EXTENSION_IDS` on the production server with the published
extension ID before using the authentication handoff.

The Notes workspace requires the deployment containing `GET|POST /api/notes`
and `POST /api/notes/import`. A production `404` means the web server predates
the Notes API: deploy the current ScholarCal app before debugging extension
CORS. Extension API requests are made by the service worker under the manifest
host permissions, not directly by the Canvas page.

## Chrome Web Store release

Run `npm run extension:package` from the repository root to test, validate, and
package a production-only ZIP under `dist/extensions/`. Localhost permissions in
the unpacked development manifest are removed from that artifact, and the broad
development Supabase permission is narrowed to the production project configured
in `release.config.json`. See [STORE_RELEASE.md](./STORE_RELEASE.md) for the full
submission checklist, permission justifications, listing copy, production
extension-ID setup, and website-link handoff.

## Architecture

```
extension/
├── manifest.json              # Chrome Manifest V3 config
├── background.js              # Service worker (auth, caching, API proxy)
├── content-scripts/
│   ├── calendar-model.js      # Host-independent week/date model used by adapters
│   ├── canvas.js              # Canvas calendar adapter + workspace launcher
│   └── overlay.css            # Styles for injected overlays
├── popup/
│   ├── popup.html             # Extension popup (sign in / status)
│   ├── popup.css              # Popup styles
│   └── popup.js               # Popup logic
├── sidepanel/
│   ├── index.html             # Side panel (events, chat, quick-add)
│   ├── sidepanel.css          # Core side panel styles
│   ├── workspace.*            # Calendar connections + study tracker
│   ├── upgrade.js              # Typed weekly-limit card + safe pricing handoff
│   ├── recorder.*             # Consent-gated lecture recorder
│   ├── notes-workspace.*      # Native notes and explicit import
│   └── sidepanel.js           # Calendar, assistant, create-event orchestration
├── icons/                      # Extension icons (16, 32, 48, 128px)
└── README.md
```

## File Overview

| File | Purpose |
|------|---------|
| `background.js` | Service worker: session-scoped access tokens, a persistent refresh credential in trusted-only extension storage, event caching, alarm-based polling every 5 min, message router, and API proxy |
| `calendar-model.js` | Pure week/date grouping used by the Canvas host adapter and testable without Canvas DOM assumptions. |
| `canvas.js` | Embeds a scoped ScholarCal week on Canvas, adds low-impact day markers, and launches the shared side-panel workspace. Uses `MutationObserver` for SPA navigation. |
| `overlay.css` | Scoped styles for injected elements (all `scholarcal-` prefixed). Supports light and dark mode. |
| `popup.js` | Three states: loading → signed out → signed in. Launches OAuth flow and side panel. |
| `sidepanel.js` | Calendar, assistant, target-aware event creation, workspace, and recorder tab orchestration. |

The extension intentionally keeps note entry plain text. It does not bundle a
second copy of ScholarCal's rich-text, LaTeX, or visual equation editor. After a
save/import, **Open saved note** reads the note inside the panel. **Refresh notes**
reloads the library; **Load more notes** retrieves older pages. Rich formatting is
rendered safely; equations show their source and embedded images show their alt
text. Full rich-text editing remains in the web app. Imported content is sent only after the user checks the
explicit confirmation box, and a legacy `meeting_id` is never treated as a
first-class note identifier.

## Backgrounds

Customize background offers bundled Forest and Mountain lake photos, Aurora,
and Midnight reset. JPG/PNG/WebP uploads up to 10 MB are resized to 1600px and
saved to the signed-in ScholarCal account through `/api/appearance` (re-encoded
server-side) and cached locally. Changes sync on focus or within 30 seconds while
open. The website, desktop, and mobile apps honour a "use this background in the
apps" switch in Settings; the extension always shows it. Photo sources and
licenses are in `sidepanel/backgrounds/CREDITS.md`.

Recorder uploads retain failed segments while the panel remains open. Retry stop
retries them before processing a summary. Keep the panel open until saving finishes;
closing the panel stops capture and may lose unsent audio.
