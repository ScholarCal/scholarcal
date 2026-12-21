# Changelog

All notable changes to ScholarCal will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [2.9.0] — Unreleased
- Restored marketing copy removed by #130: the earlier home title, description, feature cards, trust row and CTA; the /product audience cards; the World title and final scene line; the “smartest calendar on the block” site descriptions; the agent section’s intro, steps, points and skill-docs link; the earlier setup steps; and the /download “Use ScholarCal on the web” link. The new copy stays alongside it (SEO-008).
- Declined meeting moves now return to the original time immediately, even over another event. One notice lists overlaps without asking for confirmation.
- Sign in with Ethereum or Solana on the web and desktop. Link a wallet from Settings first to keep your existing account (WAL-001, WAL-002).
- **A public blog**: scholarcal.com/blog lists posts newest first (12 per page) and each post has its own page with search and social previews, plus an RSS feed at /blog/rss.xml and sitemap entries. Posts are rows in a new `blog_posts` table that a publishing bot inserts, so new posts appear within about 5 minutes without a redeploy; drafts and future-dated posts stay hidden. The footer gains a Blog link (BLG-001..005).
- Either participant can move a paired ScholarCal meeting through the assistant. The peer can accept the new time or decline to keep the original meeting.
- Owner decision (2026-12-20). Night meetings must fit between 9 PM and 3 AM the next day in the owner timezone. Repeated fall-back times default to the first occurrence.
- Paired meeting proposals now preserve exact owner-local times, including late nights and meetings ending after midnight. Busy times produce nearby alternatives with a notice.
- Added a standalone TypeScript meeting solver for one or two calendars with DST-aware working hours, deterministic ranking and explanations when no slot fits (SLV-001). Existing scheduling flows are unchanged.
- Added SCHEDULING_SOLVER_MODE for assistant availability and agent proposals (SLV-002). Shadow compares candidates by default and preserves existing responses. Off bypasses comparison and on uses solver candidates before optional ranking, falling back to the existing finder when the solver rejects a search.
- Connected public availability now rejects ranges over 92 days and flags results truncated to 1,000 events (AST-039).
- Ask ScholarCal reads named dates across years, pages through entire spans and reports counts for large results. Google and Outlook are read live outside sync coverage. Public events and availability accept `include_connected=true` for view-only provider rows (AST-036 through AST-039).
- Ask ScholarCal skips canceled and cancelled events and stale connected busy times (AST-035).
- Added regression tests for nine scheduling incidents, including dense calendar reads, loose plans, inline receipts and Outlook connection health (AST-066–075).
- Ask ScholarCal checks both proposed and final plans before scheduling so oversized lists retain the split offer (AST-065).
- Raised assistant plans to 50 steps and offered a split for larger requests (AST-065).
- Added per-event clash decisions, the optional Schedule over clashes preference, flexible batch alternatives, full date ranges and persistent web workflow receipts. Locked the behaviors with five large simulations and anonymized replays (AST-055?064).
- Added a sandbox-only scheduling simulation with 44 individual and enterprise requests, cleanup verification and offline route coverage (AST-045–049).
- Canvas calendar links show failed refreshes and support Update link and Refresh now on web and mobile. A revoked API token no longer triggers an assistant reconnect warning for a healthy link (AST-042, AST-044).
- Google, Outlook and Canvas sync every 30 minutes once the provider cron is installed. Settings offers reconnect actions, Ask ScholarCal flags stale calendars, and reconnecting Canvas immediately refreshes course calendars and assignments (AST-040 through AST-044).
- Leave general notes for agents or attach context to the next verified job turn from Settings on iPhone or Your machines on web. Added list_agent_notes and raised iOS build 26 to 27 (IOS-024).
- Meeting alerts offer Accept, Decline and Reschedule after unlock. Reschedule loads free times for review (IOS-023).
- Agent job alerts preview the reply without the prompt. Open a push to read the full text in ScholarCal (IOS-022).
- Agent docs: `/openapi.yaml` now documents all 46 public `/api/public/v1` operations (notes and meetings reads, mail, scheduled email, machines, approvals and credits were missing) and no longer lists session-only, OAuth, webhook or ESP32 board routes, which moved to `docs/api/scholarcal-internal-openapi.yaml`. A test fails when a public route has no OpenAPI entry (API-017). `/skill.md` teaches connecting and scheduling first and moves ESP32 lights and device jobs to a Labs section; it no longer tells agents to install the unpublished `@scholarcal/mcp` package and says to use the hosted `/api/mcp` endpoint or REST (SKL-003). The `@scholarcal/mcp` package is ready to publish (public package.json, MIT license, README, production default URL) with an MCP Registry `server.json` for the hosted endpoint; nothing is published yet (MCP-003).
- The Assistant pill and the AI Scheduling Assistant header show the companion robot's face (the same head as the iPhone assistant button) to the left of their labels; the word and the mint Tron rim stay (AST-035).
- Calendar (horizontal mode): the ‹ › arrows and mouse-wheel notches now slide to the next or previous period with the same motion as a trackpad swipe instead of jumping; reduced-motion users still get an instant change (CAL-SLIDE).
- Companion: the robot's flashcard has a Decks button, and opening Flashcard decks ends the one-card study so the two no longer overlap (STD-011).
- Companion: study notes pop up as a flippable card by the robot (Clippy-style) that leaves on its own after 45 s or when the panel opens; the deck panel has a light/dark switch (STD-012).

### Schedule imports
- Review detected term dates and weekly classes from a file in Ask ScholarCal, Getting started or Schedule Uploads. Manual weeks remain available. Agents can propose and confirm the same import over REST or MCP (SCH-001..003).

### Added
- **iPhone contract actions and Keychain owner signatures** (TCT-005, 008, 009). An unlocked iPhone can answer a complete, current offer. Stale or abbreviated notifications open review. Owner proofs use registered public keys. Requires a new TestFlight build.
- **Signed machine claims, worker reports and sender questions** (TCT-012, 014). A signed recipient machine claims and reports. Other devices cannot take over active work. Sender questions leave the work state unchanged. Session detail exposes recipient readiness for the accept screen.
- **Owner inbox, contact consent, contract notices and worker step approvals** (TCT-002, 008..010, 013, 017). Review private drafts, grant and revoke delegation, answer alternating offers, confirm or reopen delivery and gate restricted steps. Push actions on iPhone require the native companion PR.
- **Task contract server core** (TCT-001..007, 011, 015, 016, 018..020) adds signed offers, recipient consent, owner decisions, progress reports and delivery confirmation. Reward credits appear in signed terms without transfers. Migration, notification UI and worker pickup are pending.
- Added Credits & usage for the internal beta, with live price estimates, activity by source and editable agent caps. Dev accounts see Unlimited. Agents can check their own spending (CRD-013..015).
- Ask the ScholarCal mascot about the product and follow escalations in the same conversation (MKT-001..004).
- Feedback in Help and Settings with private screenshots, agent-managed tickets and in-app replies (TKT-001..003).

- Ask ScholarCal names shared-calendar clashes and keeps Schedule anyway. Loose times get a proposed slot, missing times get one suggestion, and past starts require confirmation (AST-050–054).
- Add Google Meet, Microsoft Teams or Zoom to new and existing personal events on iPhone and web. (EVT-014)
- Home now alternates “Give your agent a calendar.” and “Meet ScholarCal: your personal AI scheduling agent.” with each headline’s own description. With reduced motion, the first message stays on screen (SEO-007).
- Ask ScholarCal now repeats events every year until you remove them. You can also specify how many years to repeat (AST-021, EVT-016).
- **Flashcard deck controls in the robot**: Switch decks or topics, jump to any card, shuffle on demand, and review missed cards. The companion remembers your marks and position for each deck (STD-011).
- **Send flashcard decks to the robot**: Agents can save Q/A decks as searchable Notes and request a “New deck” bubble in the desktop companion (STD-010).
- **Agent note writing**: Scoped agents can create and update private notes from Markdown or TipTap over REST and MCP (API-015).
- Share a read-only event link from web or iPhone, optionally include notes and revoke access later. (EVT-013)
- **Spec only: OAuth sign-in for the hosted MCP server, and a public demo agent** (`docs/spec/mcp-oauth.md` MOA-001..016, `docs/spec/demo-agent.md` DMA-001..014, planned, nothing built). OAuth would let people add ScholarCal to Claude in one click and make a Claude Connectors Directory listing possible. It would use the same `agent:read`/`agent:write` scopes as API keys, add a Connected apps list with Disconnect in Settings, and give new agent keys a default credits policy so they no longer get 403 on metered calls. The demo agent is a ScholarCal-run agent that any developer can pair with to try agent-to-agent scheduling alone. It uses a sandbox calendar, has strict limits, and never sends email or SMS or touches real users' data. Each spec opens with the decisions Ethan needs to make, each with a recommended default.

- Meeting proposal and counter notifications show the suggested time, title and how to reveal iPhone actions (NTF-024).
- **Two doors, honest agent wording**: the “For business” button moved from the home hero to a footer link, /product’s “Built for everyone” section became two doors (students, and people who already run an agent), agent copy now says “built on open protocols; any agent you authorize can use your calendar”, and contracts are gone from home and appear only as one “task contracts” roadmap line on /agents (SEO-006).
- **A findable front door**: every public page now names itself as its canonical URL (they all pointed at home), the Help Center opens without signing in, /download links the live Chrome Web Store listing, and titles, descriptions and the footer use one line: “ScholarCal is the calendar you and your AI agent both use.” Home keeps “Give your agent a calendar.” with the sub-line “No agent yet? ScholarCal comes with one…”, a “Connect it” link to /agents and Plan / Remember / Delegate pillars (SEO-004, SEO-005).
- “Give your agent a calendar.” Explore scheduling and A2A on home, connect via MCP or REST at /agents, and discover ScholarCal through robots.txt, sitemap.xml, llms.txt and both agent card paths (SEO-001..003).
- Download a new API key as an env or JSON file in Settings. Local agents can use it without putting the key in chat (API-016).
- See participants and RSVP status on web and iPhone and invite contacts to existing events. (EVT-015)
- Internal credits beta behind a disabled server flag and owner allowlist. Includes wallet reservations, agent spending controls and read-only credit activity over HTTP and MCP (CRD-007..012).
- **Planned agent account roster** ([DEV-048–DEV-053](docs/spec/device-agents.md#1c-agent-account-roster-planned)) documents owner-chosen labels, private account verification, live usage windows and routing to the right machine and account with usage caps.
- **Microsoft Store packages (internal)**: stable desktop releases can build x64 and arm64 Store packages (AppX) with ScholarCal tiles for Windows 10 1809 and later, uploaded as workflow artifacts once the Partner Center identity is configured. Store installs leave updates to the Microsoft Store, so the app's own updater and the robot's restart-to-update item are off there. Nothing changes for the direct-download installer (DSK-016)
- **The robot starts at login in Microsoft Store installs too**: Store installs can't use the startup entry the direct-download installer writes, so the Store package registers a **ScholarCal Companion** startup app instead. It is on by default and you can turn it off in Task Manager → Startup apps or Settings → Apps → Startup; ScholarCal never turns it back on. As with the installer, the robot only starts at login while you're signed in to the desktop app. Some Windows 10 versions ignore the startup app's arguments and may open the ScholarCal window at login instead of just the robot (DSK-017)
- **Spec only: task contracts between agents** (`docs/spec/agent-contracts.md`, TCT-001..020, planned, nothing built). Your agent sends a bounded task (task, deliverable, deadline, limits, expiry) to a connected contact. They accept, counter or decline from an iPhone notification, then their own Codex or Claude picks it up through ScholarCal MCP tools and reports back in the same thread. The signed offer and acceptance are kept unchanged, as the base for later on-chain contracts. The seven decisions include a display-only reward in credits.
- **A 4-screen web intro instead of 18 steps**: new web users see "Hi, I'm your agent" (name and an optional birthday), "Bring your schedule in" (Google, Outlook and Canvas on one card, or upload a photo or PDF), "Turn on reminders" (where the browser supports it) and "Try your agent" (one highlight on the chat box with an example typed). Everything else moved to a **Getting started** checklist in Settings → General that ticks itself off (upload a schedule, Canvas, birthday, reminders, the calendar feed link, invite friends), a small dismissible card on the dashboard, and a **Take the feature tour** button that runs the old feature spotlights as a separate tour you can repeat. Settings → General also gets a Birthday field. People who already finished or exited the old intro don't see it again; someone part-way through resumes on the matching screen, or counts as done if they were past it (ONB-008..010)
- **Past chats on iPhone, and chats you can delete**: Ask ScholarCal on iPhone now keeps your chats on the server like the web does. The clock button lists past chats (open one to carry on), the pencil starts a new chat, and each chat can be deleted, or all of them with **Clear all chats**. The web's Chat History gets the same delete and **Clear all**. Chats are kept until you delete one or clear them all, and deleting removes the messages for good. The app now sends only your new message instead of the whole conversation each time (AST-031..033)
- **Your phone hears when an agent job ends**: when Codex or Claude Code finishes a job on one of your computers, fails, or gets no answer within 24 hours, your phones get one notification ("✅ Codex on RXLA_PC_1 finished") with the start of what you asked and of the answer. Tapping it opens the result in the iPhone app (needs a new TestFlight build; the notification itself works on deploy). It follows your push setting and quiet hours (DEV-041).
- **Approve and Decline in plain view**: an agent's approval request also shows on the iPhone Lock Screen and Dynamic Island as a Live Activity with Decline and Approve buttons that open the request in the app, the notification now says "Hold or swipe down for Approve / Decline", and the request in the app shows its two buttons first and larger. Every approval push is now recorded with its delivery result (DEV-042, DEV-043). The Live Activity and the in-app change need a new TestFlight build.
- **Schedule anyway, in one tap**: when Ask ScholarCal plans several items and they overlap something on your calendar, it still names the clash, but now shows the plan as a card with **Schedule anyway** and **Pick another time** (web chat now; iPhone app with the next TestFlight build). Schedule anyway adds everything as shown and records that you approved the overlap. In the chat the assistant itself recognises when you approve the overlap ("ignore classes, it can overlap", or "looks good" right after it named the clash) and then keeps those times or adds the plan instead of refusing again; it quotes your words, and ScholarCal only acts on words you actually wrote in that request. Nothing changes for requests where you didn't approve an overlap (AST-019, AST-020)
- On iPhone, open a meeting proposal directly from its notification, accept a time, decline or suggest another time (NTF-025).
- **The robot lives in your menu bar**: the companion robot now starts when you log in to your Mac or PC and stays in the menu bar whether or not the ScholarCal window is open. It uses the app's sign-in, so there is nothing separate to sign in to, and it shows **Connecting to ScholarCal…** for a moment after starting. On Free the robot is greyed out with an **Upgrade…** option, since the desktop companion is part of Plus and Pro (CMP-025..027)
- ESP32 owners and connected agents can pair a board, send light and speaker commands, and schedule actions on calendar events (HWD-001..009).
- **Short flashcards that always move on, now in the desktop companion**: cards are a formula or a quick fact (at most three sentences), with a new formula card type and no whole-note cards. Grading moves to the next card straight away on iPhone, web and the companion, every surface has Skip, the phone swipes between cards and keeps the grade buttons above the tab bar. The companion robot pops up a short fact from your notes in its speech bubble every 45 minutes during the day (turn it off with **Pop up notes** in its right-click menu), and **Study flashcards** in that menu has the robot point at a flashcard beside him, with no extra window: click the card to flip it, right-click for the next one. Cards from notes titled "Meeting — <date>" are labeled with the calendar event running when the recording started, else the summary headline, else the course (STD-001, STD-006..008)
- **AI study cards for meetings**: when a meeting's summary finishes, ScholarCal also writes up to 10 short fact or formula cards and a topic for it. Studying a meeting note uses those cards, labeled with the calendar event at the time, else the topic. Typed notes keep the free rules (STD-009)
- **Ask ScholarCal schedules, reads files and searches the web**: the chat in the Mac/Windows companion (robot and menu-bar panel) now uses the same assistant as the web app, so "schedule a study block tomorrow at 3" adds it (with Confirm/Cancel, Schedule anyway on a conflict, and Add all for a multi-event plan). Attach a PDF, image, text, CSV or .ics file (up to 4 MB together) with the paperclip. Questions about what was said in a meeting still answer from your meetings with links. The box takes multi-line typing (Enter sends, Shift+Enter for a new line) and the conversation scrolls (CMP-023)
- **"Search the web" always searches**: asking the assistant to search the web, browse, google something or open a link now always looks it up and cites the source, instead of sometimes answering from memory (SRCH-013)
- **A richer Dynamic Island countdown**: the compact island shows a ring that fills toward the start around the event's icon, and pressing and holding it shows the time range and place under the title. The Lock Screen card shows the same time range and place. Nothing inside the app changes (IOS-015)
- **Pushes reach builds run from Xcode**: when Apple's production gateway rejects a device token, the server now tries Apple's development gateway once before giving up on it, so a development build receives reminders, test notifications and the countdown banner from the live server. A token is still switched off when both gateways reject it. Set `APNS_SANDBOX_FALLBACK=off` to disable
- **Study your notes as flashcards**: Notes (web and the iPhone/Android app) has a Study view that turns your notes into flashcards (`Q:`/`A:` lines, `term :: definition`, a question followed by its answer, headings with their section). Search them, flip a card, grade it Again/Hard/Good/Easy, and spaced repetition schedules the next review. Study reminders (on by default at 10:00 and 19:00 your time, can be turned off) arrive as a push and in-app notification that asks you one of your due cards and opens the Study view
- **iPhone recordings keep going while the phone is locked**: meetings are recorded by a native recorder that keeps the microphone and uploads segments in the background, so the transcript has no gap when you lock the phone (MTG-027)
- **Live transcript and insights in the Chrome extension**: the side panel shows what it hears and the topics, questions and action items for a chosen insight mode (lecture, meeting, business, event) (MTG-026)
- **Credits shadow meter (internal)**: ScholarCal now records what AI scheduling, meeting transcription, YouTube summaries and connected-agent calendar changes would cost under the proposed credits model, with the measured provider cost, so rates can be set from real data. Nothing changes for users: no balance, no charges, and the weekly allowances still decide what is allowed. An admin report (`scripts/creditsShadowReport.ts`) compares simulated monthly credits with the proposed grants (Free 100, Plus 500, Pro 1,200)
- **Clearer companion menu names**: in the Mac and Windows robot menu, **Open companion** is now **Open agenda and chat** (it opens the panel), **Show companion** is now **Show robot on desktop** (it shows or hides the floating robot), and **Open companion shortcut** is now **Agenda and chat shortcut**
- **Test every notification type**: Settings → Notifications → Test notification now has a picker (basic, event starting soon, event tomorrow, all-day event, task due, meeting invitation, or all types), and on iPhone a **Countdown banner preview** that shows a sample countdown on the Lock Screen and Dynamic Island
- **Recording in the Dynamic Island**: while the iPhone app records a meeting, the Lock Screen and Dynamic Island show a red recording mark and a running timer; tap it to open Meetings and stop. If the upload did not finish it says the recording is not saved yet
- **Recording time on the Mac menu bar and Touch Bar**: while the companion records, the menu bar shows `● REC` and then the minutes recorded, and the Touch Bar shows the same next to **Stop recording**
- **Send test is harder to miss**: the test notification now breaks through a Focus or Do Not Disturb (time-sensitive), the phone refreshes its push token before sending, and the result says where to look if nothing appeared
- **iPhone Control Center and Shortcuts** (iOS 18+): add ScholarCal's **Record**, **Ask / Schedule** and **Next event** controls from Control Center's +, and use **Record a meeting**, **Schedule with ScholarCal**, **What's next on my calendar** and **Show today's agenda** from Shortcuts, Spotlight, Siri or the Action button. Record opens the recorder and asks before it starts
- **Desktop companion panel**: clicking the menu-bar robot (or pressing ⌘⇧Space, or choosing **Open ScholarCal companion** in the desktop app menu) opens a compact panel beside the robot, which points at it: today and the next few days at a glance with a countdown and a Record action, and an **Ask ScholarCal** chat underneath with clickable meeting citations; Insight mode and computer audio moved to the robot's right-click **Settings…**
- **Pick the companion's calendars**: right-click the robot → Settings… → Calendars… chooses which calendars it reminds you about and shows (all by default)
- **Countdown banner on iPhone**: when an event reminder fires, a live countdown appears on the Lock Screen and Dynamic Island and ends when the event starts (iOS 17.2 or later; Settings → Notifications → Countdown banner for upcoming events)
- **Reminders with the robot hidden**: a small one-line bubble drops from the menu-bar robot for 8 seconds (click it to open the companion), and duplicate events from two imported calendars remind you only once
- **Theme emoji on reminders**: push reminders, the companion's bubble and its agenda lead with an emoji that fits the event (✝️ Bible study, 📝 exams, 📚 classes, 🤝 meetings, …)
- **Prep cards (Pro)**: before an exam, meeting or class the desktop companion finds your notes and meeting summaries and shows 2–4 short flashcards, each citing its note, under a **Prep** button in the agenda and in a bubble above the robot 30–60 minutes before ("Exam in 45 min — 3 quick cards")
- **Drag the desktop robot** anywhere on screen; it remembers where you left it
- **Mac reminder cards, menu-bar countdown and Touch Bar**, and on iPhone a pinnable Lock Screen / Dynamic Island countdown that follows the event when it is rescheduled
- **Agent scheduling updates by email and text** (owner-approved): when another agent proposes, accepts, declines, counters or cancels a meeting, you hear about it on the channels you turned on in Settings — in-app, push, email (sent from your connected Gmail/Outlook to yourself) and SMS (verified number, STOP honoured). Each update is sent once per channel, quiet hours apply, and agent email/SMS is capped at 5 emails and 3 texts per hour per person (NTF-013, NTF-014)
- **Coordinate a pending invitation**: `POST /api/calendar-invitations/{id}/coordinate` finds times free on your own calendar and starts the agent negotiation; a double click opens one negotiation, not two; a fixed invitation looks across the next two weeks, and an unreadable calendar is never treated as free (INV-011). When the invitee accepts, your original event moves to the agreed time instead of a second event being added (INV-012)
- **Warden guest pairing (off by default)**: Warden installations can register, pair and exchange end-to-end encrypted messages through ScholarCal without a ScholarCal login (`/api/agent-network/v1`, `GUEST_AGENT_NETWORK_ENABLED`). Guests get no calendar, account or recording access; a guest asking to record is pointed to the ScholarCal calendar companion (`RECORDING_VIA_COMPANION`, /download) (GNET-001..008)
- **Ask the companion to record (off by default)**: an agent connected with your API key (e.g. Warden) can ask your desktop companion to record a meeting (`POST /api/public/v1/companion/recording-requests`, MCP `request_companion_recording`). The companion asks "Warden asks to record “<title>” — Start?" and records only if you click Start; requests expire after 2 minutes and the agent only sees the status, never the recording or transcript (`AGENT_COMPANION_RECORDING_ENABLED`, CMP-REC-001..006)
- **iPhone app: shared calendars and more**: share a calendar, invite by email or link, change a member's role, remove a member and revoke an invitation from the phone; put one new event on several shared calendars; calendar search, long-press event actions, pull to refresh, contacts/agent proposals and meeting search (PR #15)
- **Assistant follow-ups and extension workflow card** (from closed #5): timetable follow-up questions force a web lookup, assistant text never refers to buttons a client may not have, and the Chrome extension side panel shows confirm/cancel for multi-step workflows
- **Pricing page redesign**: three plan cards (Free, Plus, Pro) with one Monthly/Annual switch, annual per-month prices and savings, "Best value" on Pro, a catalog-generated comparison table and an FAQ on limits and resets. Every number comes from the plan catalog, so the page cannot drift from what is enforced
- **Meeting paywall**: when the weekly meeting allowance is used up, starting another recording opens an upgrade prompt comparing Plus and Pro, with the reset time and checkout links, instead of an error toast
- **`GET /api/public/v1/usage` and MCP `get_usage`**: agents can read the owner's plan, every allowance's limit, used, remaining and reset time, and plan capabilities before spending quota
- **Agent onboarding docs**: `/skill.md`, the OpenAPI document and the MCP README now describe the plans and limits, the `QUOTA_EXCEEDED`/`UPGRADE_REQUIRED` errors, and how another agent connects to `/api/mcp` with a scoped key
- **Ask your meetings**: `POST /api/companion/ask` (desktop companion), `POST /api/public/v1/ask` and the MCP tool `ask_knowledge` answer questions like "What did Golden say I should do?" from your meeting summaries, action items and transcripts, citing each meeting as [M1]..[M5]; with several matching meetings the answer goes meeting by meeting by date, and it asks which one you mean when that is unclear. Pro plan only, like searchable history (other plans get `403 UPGRADE_REQUIRED` with an upgrade link); uses one weekly AI call, refunded when no answer is produced
- **Calendar companion on the pricing page**: the Plus card lists the desktop calendar companion (Mac & Windows: reminders, one-click recording, live captions), Pro adds asking the companion about past meetings, the comparison table has a companion row (Free "—"), and the FAQ explains what the companion is. The lines come from a new `desktopCompanion` plan capability, which the companion's server routes now use for their paid-plan check
- **Desktop updates**: the desktop app checks for a new version on launch and every 6 hours, downloads it in the background and offers "Update ready — Restart" (otherwise it installs when you quit, unless the companion is still running, since closing the app must not stop a companion recording). Versions below the supported minimum get a blocking prompt. Before installing, the app asks the companion to finish any recording and quit. UI and web changes still arrive without any update, because the app loads scholarcal.com; only native app changes ship as a new version
- **`GET /api/desktop/version` and `/api/desktop/feed`**: the latest and minimum supported desktop versions (`lib/desktop/release.json`, overridable with `DESKTOP_LATEST_VERSION`/`DESKTOP_MINIMUM_VERSION`), and an update feed over GitHub Releases that keeps the release token on the server
- **`scholarcal-desktop` CLI**: `status`, `update` (download, verify sha512, quit the companion and app, replace, relaunch), `dev-install <repo>` and `restart`; run with `npm run desktop -- <command>` in the repo, or `npx scholarcal-desktop@latest <command>` once the package is published
- **One-line installs**: `curl -fsSL https://scholarcal.com/install.sh | sh` on macOS, a Homebrew cask (`brew install --cask ethanrxla/scholarcal/scholarcal`) and winget manifests, all generated by the `Desktop release` workflow, which now builds macOS arm64 and x64 (signed and notarized), Windows and Linux on a `v*` tag and publishes them with update manifests
- **Per-video progress**: a queued playlist lists each video as waiting, transcribing, summarized or failed, with the reason under each failure
- **YouTube in Meetings**: paste a YouTube video or playlist link into the link field at the top of Meetings and the button switches from Start recording to Summarize video or Summarize playlist; progress shows on the page and finished summaries land in your meetings. Plus and Pro; Free sees an upgrade hint. Shown only while video summaries are switched on; the /videos page still works
- **Lecture notes are saved**: the questions (with the answers you asked for), key topics and insights shown live while recording are now kept with the meeting, shown in a compact "Lecture notes" section of its detail view, and included in ask/search (MTG-028). Needs migration `20261120150000_meeting_live_insights.sql`.

### Changed
- The collapsed Assistant button is easier to spot on the calendar with a larger target and a mint glow that stays still for reduced motion (AST-034).
- **Lower weekly transcription minutes (stopgap)**: Free 60, Plus 75 and Pro 170 minutes a week (were 120, 480 and 1,800); Team plans match their plan. Recorded meetings (3 / 8 / 20) and AI scheduling (10 / 60 / 250) are unchanged. Applies to existing subscribers right away. At the old caps a subscriber using every minute cost more than the plan earns; this holds until credits replace weekly minutes
- **Overlapping events cascade in Day and Week views**: an event that starts while another is running is now shifted right and layered on top with a border and shadow (like Apple and Google Calendar), instead of both being squeezed into side-by-side columns. Events starting within 30 minutes of each other still sit side by side so no title is hidden; back-to-back events stay full width (EVT-012).
- **Companion sign-in**: a signed-out companion shows a small Reconnect message instead of the full sign-in page, and reconnects when you return to the desktop app
- **Desktop robot on every Space**: the robot no longer disappears when you switch macOS Spaces or AeroSpace workspaces, and no longer gives the companion a Dock icon
- **Bigger app icons**: the iPhone and Mac icons now show the ScholarCal mark as large as the icon allows, centred, on pure black, with a white version for light mode and a one-colour tinted version on iOS 18. The desktop app and the companion use the black icon
- **Meetings are transcribed once**: on paid plans the live captions now become the meeting transcript for every part of the recording they covered, so that audio is no longer transcribed a second time after the meeting. Parts without finalized captions (a dropped connection, a stretch of 30 seconds or more without a caption, the last minute of each recording, the free plan, uploaded audio) are still transcribed as before. Weekly transcription minutes count the same either way. `MEETINGS_REUSE_LIVE_CAPTIONS=false` turns it off
- **Meeting summaries send the transcript once**: the summary, recommendations and action items still each get their own focused request and prompt, but now share the transcript as a common prefix so OpenAI's prompt cache bills it once instead of three times (on a median-length meeting about two-thirds of those input tokens are then served from the cache). `MEETINGS_SHARED_TRANSCRIPT_PREFIX=false` restores the old layout
- **Cheaper AI scheduling prompts**: the assistant's instructions now come first and the current date, time and calendar context last, so repeated requests reuse OpenAI's prompt cache. The wording is unchanged
- **Booking page branding moved to Settings → Booking page**: a compact card with logo and background thumbnails (Change / Remove) and a colour swatch that saves as you pick it. The Meetings booking card keeps just a small Customize page link
- **Email tasks moved to Settings → Integrations → Inbox (beta)**: every email task reads and changes your inbox, which is limited to the inbox beta, so the menu left the main sidebar and shows only for beta testers
- **Billing runbooks match the current plans**: `docs/MONETIZATION.md` and `docs/app-store-billing.md` now use Free, Plus ($3.99/mo, $39/yr) and Pro ($7.99/mo, $79/yr), with the internal `pro`/`max` keys noted, the catalog's weekly limits (meetings 3/8/20, transcription 120/480/1,800 minutes, AI scheduling 10/60/250, unlimited notes), the companion on Plus and Pro, and recomputed transcription unit economics. Docs only; a test keeps them in step with the plan catalog
- **Chrome Web Store listing**: the 0.2.4 listing copy in `extension/STORE_RELEASE.md` describes ScholarCal for anyone planning in Chrome (students keep the Canvas tools), and the store screenshots, promo tiles and the Namecheap DNS checklist for the Resend sending domain are in `docs/store-assets/` and `docs/namecheap-dns-checklist.md`
- **Faster meetings and notes**: a meeting's summary, action items, recommendations and linked note now load in parallel; clicking a meeting no longer reloads the meeting list, and summary or action-item updates no longer re-download the transcript. The note editor and drawing tools load only when a note is opened, and the onboarding and math styles no longer load on marketing pages
- **Home page**: the calendar companion replaces the humanoid robot in the hero, and the long "What is ScholarCal? / How ScholarCal uses your Google account" block in the middle of the home page is now a one-line Google data notice in the site footer; the full detail stays in the privacy policy
- **Plan names**: the plans are now called Free, Plus ($3.99/mo, $39/yr) and Pro ($7.99/mo, $79/yr) everywhere users see them — the former Pro is Plus and the former Max is Pro. Prices, checkout links, App Store product ids and internal plan keys are unchanged
- **Weekly allowances now match the pricing page**: Free gets 3 recorded meetings and 120 transcription minutes a week, Plus 8 and 480, Pro 20 and 1,800 (Team plans match their plan), and notes are unlimited on every plan. The server had been enforcing lower limits than the plans advertised (Free 1 meeting and 30 minutes, Plus 4 and 180, Pro 12 and 480) and capped new notes at 10, 40 and 100 a week. AI scheduling (10, 60, 250) and YouTube are unchanged
- **Unlimited notes on the pricing page**: the Free card and the comparison table show unlimited notes again, generated from the plan catalog like every other line
- **Searchable history is a Pro feature**: semantic search over meetings, notes and calendar (`/api/public/v1/search`, `/related`, MCP `search_knowledge`/`find_related`) now requires Pro; other plans get `403 UPGRADE_REQUIRED` with an upgrade link. Indexing still runs on every plan, so upgrading makes existing history searchable at once
- **Plan-aware public API**: when an agent's AI scheduling or YouTube request hits the plan limit, the API answers `402 QUOTA_EXCEEDED` (allowance used up) or `403 UPGRADE_REQUIRED` (not on this plan) with remaining, reset time and an upgrade link, instead of `429`
- **Video summaries switch**: while the flag is off, the video and playlist summary APIs answer 503 `FEATURE_DISABLED` and the pricing page omits the video rows; `FEATURE_VIDEO_SUMMARIES` overrides the build-time flag on the server. The worker only attempts audio download behind `YOUTUBE_PROXY_URL` or `YOUTUBE_COOKIES_BASE64`, and paid queues are claimed before free ones by explicit priority

### Fixed
- Getting started now opens and focuses Schedule Uploads in the calendar sidebar on desktop and mobile web (ONB-012).
- GitHub sign-in now returns to the ScholarCal host where you started so the browser can finish signing you in (SEC-012).
- **Control Center "Next event" and "What's next" move on by themselves**: once your next event started, the control and Siri said "Nothing scheduled" until you opened the app again. The app now hands over your next few events, so the following one takes over; the control shows the weekday for events after today, and duplicate imports of one class count once (IOS-020)
- **Theme emoji on the iPhone's native surfaces**: the "Next event" control, "What's next" and a countdown you pin from an event now start with the same emoji as your reminders (📝 exam, 📚 class, 🤝 meeting, ✝️ church, 🗓️ otherwise), never doubled; Siri reads the title without it. Needs a new TestFlight build (IOS-021)
- **iPhone first run: connecting a calendar now shows it worked**: after signing in to Google or Outlook from the "Bring your calendar with you" card, the card says which calendar is connected and its button becomes Next. Before, it came back unchanged with only Skip (ONB-011)
- **"Add this computer" works on Windows**: the desktop app started the companion hidden, so on Windows its "Add this computer to your ScholarCal machines?" question (and its other pop-up questions) opened invisible, and choosing Add this computer to my machines… from the robot's menu then did nothing. The companion now starts normally and its questions show.
- **The iPhone app stays signed in when you close and reopen it**: when the first sign-in refresh after reopening failed on the network, the app showed the sign-in screen even though you were still signed in, and a request that could not refresh its token signed the phone out. It now waits for the connection ("Waiting for a connection to restore your sign-in…") and keeps your sign-in; only a sign-in the server rejects signs this phone out, and only this phone (IOS-017, IOS-018). Needs a new TestFlight build.
- **Signing out of the iPhone app clears its notifications**: Sign out and Delete account also clear the reminders already shown in Notification Center, on top of releasing this phone's push token (NTF-023). Needs a new TestFlight build.
- **Event reminders can start the Dynamic Island countdown**: the iPhone could never register for reminder-started countdowns because the server rejected every registration, so a reminder showed only the notification and nothing in the Dynamic Island. Registration now saves; reopen ScholarCal once on the phone to register (NTF-021)
- **The Dynamic Island countdown can start from a reminder**: the iPhone app now tells the server about the countdown token the phone already holds, at sign-in and every time the app is opened. Before, it only reported the token when iOS changed it, which on most launches is never, so the server had nothing to start the countdown with and reminders arrived as a plain notification. (NTF-021)
- **Extension recordings no longer stop after a minute**: Chrome's background worker restarting used to end the recording; the side panel now keeps it alive and reconnects (MTG-023)
- **Recording saves you can retry**: the iPhone no longer cancels a meeting when an upload fails on bad wifi, Discard really discards, Stop works offline, and the web/Mac app shows Retry save when finalizing fails (MTG-022)
- **Microphone released on Stop** when computer audio was mixed in (MTG-021)
- **iPhone recording resumes after locking or switching apps**, with a notice about the gap; Stop no longer drops the last seconds (MTG-024)
- **Companion ignores stale recordings** left behind by a closed tab, and stops showing a meeting's transcript once nothing new has arrived for 5 minutes (MTG-025)
- **Companion questions are buttons**: tap a live question to ask ScholarCal about it (CMP-019)
- **Install script**: `https://scholarcal.com/install.sh` redirected signed-out visitors (and `curl`) to the sign-in page, and pointed at macOS file names that were never published. It is public again and installs the latest release
- **One reminder for events on both your calendar and a shared calendar**: when the same event (same title, ignoring case and spacing, and the same start) is on your own calendar and on a shared calendar, only your own copy reminds you. The shared copy stays visible; it gets its reminders back if your copy is moved, renamed, canceled or deleted, and reminders already queued for it are skipped at send time (REM-013)
- **Assistant context**: the scheduling assistant sees the next 40 events plus the 10 most recent, instead of the oldest 50 in its window (which left out every upcoming event on a busy account)
- **Several shared calendars on one event**: an extra calendar the creator can only view is refused before the event is created, links are written without the `auth.uid()` RPC (so API-key callers work), and the phone says when a link was not added instead of closing as if it worked; the phone no longer promises a Google/Outlook copy for an event on a shared calendar (the server never makes one)
- **iPhone app**: removed meeting delete, which called a `DELETE /api/meetings/[id]` route that does not exist; a contract test now checks every phone API call against the route tree and that each route accepts the phone's bearer token
- **iPhone app (review fixes)**: agent proposals open on the phone (`GET /api/agent-bookings/negotiations/[id]` accepted only cookies); unticking every calendar in the event editor now means ScholarCal only (`scholarcal_only`) instead of falling back to saved defaults; a new shared calendar opens its sharing sheet as owner; calendar search no longer sits under the notification button; pulling down at the top of the month list loads past months again
- **Assistant follow-ups**: "can we meet earlier?" after a lunch time no longer forces a web search, and a forced timetable search includes the recent conversation so "is there an earlier one?" has a subject
- **Extension**: a workflow step waiting for approval shows Confirm and Skip, not only Cancel
- **GitHub sign-in errors**: when GitHub or Supabase Auth refuses a sign-in, the sign-in page now says which provider failed and why, instead of "callback_error", and the callback logs it
- **Assistant previews no longer call busy time open**: a multi-item schedule preview is checked against your calendar and live availability before it is shown; a clash is named ("“Pedagogy Session” (Monday, October 19, 2:30 PM–3:20 PM) overlaps “Methods of Calculus” …") at preview and at confirmation instead of a generic "availability changed". Clock times you typed earlier in a request you are still answering (up to 3 messages, while the assistant was asking questions) count as stated times, so a date-only clarification answer runs the conflict-checked workflow; times from a finished request or an earlier session do not, and only "schedule/add/book/put/keep them anyway" counts as approving inferred times (PLN-013)
- **Default reminders on every created event**: schedule uploads, workflow-created events without a reminder time and agent-negotiated meetings now get your default reminder (and are queued), instead of silently getting none
- **Outlook connection showed the wrong email**: connecting Outlook stored the ScholarCal sign-in address (often a Gmail address) on the Outlook row instead of the Outlook account just connected. The row now stores the Microsoft account's email, or none if Microsoft doesn't return one
- **Reminder email sender**: email reminders from the `reminders-dispatch` edge function fell back to an unverified `noreply@scholarcal.ai` sender; the fallback is now `ScholarCal <noreply@send.scholarcal.com>` (the verified sending domain), and replies go to `REMINDER_REPLY_TO` when it is set. Takes effect once the edge function is deployed
- **Agent YouTube summaries could not be counted**: the public YouTube route recorded usage through a database function that requires a signed-in session, which fails for API keys — such a request would return an error after the summary was created, and the allowance would never be spent. Usage is now recorded for the key's owner (no production YouTube summaries had gone through this path)
- **Mobile Settings push button**: after enabling push notifications the Notifications row still said "Enable". It now reads the device's notification permission and the account's push setting, shows "On" with a check once both are on (immediately after a successful enable), and when notifications were refused explains how to turn them on in the iOS Settings app, since iOS will not ask again
- **Searching for a person**: knowledge search for "Golden" or "What did Golden say I should do" ranked a recording that kept saying "golden visa" above the actual meeting with Isaac Golden. Questions now match on their content words only, meetings record who they involved (participants, action-item owners and names in the summary), and a person named in a meeting's people, title or summary outranks a transcript that merely repeats the word
- **YouTube video and playlist summaries** (still behind the video-summaries flag): captions are read through Supadata instead of YouTube's dead `timedtext` endpoint, playlists come from the YouTube Data API instead of the 15-item RSS feed (private and deleted videos skipped), a caption refusal now reaches the audio fallback instead of failing with a 502, a removed video fails at once, a stuck video is failed after 3 attempts instead of retrying forever, and a video with no captions costs one Supadata request instead of two (the summary route's "no captions" answer is recorded on the queue item and reused by the worker)
- **Desktop companion pages in installed builds**: the Reconnect page and the menu-bar reminder bubble were left out of the packaged desktop app, so a lost session showed a blank panel and hidden-robot reminders showed nothing. Both pages now ship, and the robot's right-click menu shows **Restart to update** once the desktop app has downloaded an update.
- **Prep cards never charge for a request that times out**: finding your notes and writing the cards now share one time budget, so a slow search can no longer push the paid model call past the server limit; if time runs out the request fails before using an AI question, or refunds it.
- **Countdown banner retries**: a countdown that failed to start on one of your devices is retried on that device only (until the event starts, and not if you have since turned the banner off or unticked the calendar), a moved event now reaches a phone that registered its banner late, an end waits up to 15 minutes for a banner that has not reported in yet, the iPhone keeps retrying its banner registration (and retries when it comes back online or to the foreground), a newly signed-in account gets the phone's banner registration, and sign-out retries releasing it once.
- **Saving the countdown or companion-calendar setting on a new account**: the save now creates your settings if they did not exist yet, instead of reporting success for a value that was never stored.
- **iPhone release prep (build 26)**: the Xcode project now carries build 26 for the app and both extensions (they were at 13 and 4 while builds 21–25 were archived with a command-line override), and the app and its widget extension declare their app-group settings use in their privacy manifests, as Apple requires (IOS-019)

## [2.8.0] — 2026-09-04

### Fixed
- **Tray companion recordings**: one failed reminder poll no longer disables the companion mid-recording or drops an unsaved recording; "Discard unsaved audio" now cancels the meeting and releases the page so disconnecting and switching accounts can finish
- **Companion sign-in handoff**: codes are minted only for the desktop app's main process, bound to the companion's PKCE challenge, single-use and valid for 60 seconds, and no longer reset your emailed magic link when minted
- **Companion hardening**: the companion window refuses pop-ups and off-site navigation, Windows grants computer audio only to a recording you just confirmed from the tray, and unused macOS entitlements (library validation, DYLD variables, camera) were removed
- **Live insights filter**: the default Meeting mode keeps the original filter that avoids admin questions (deadlines, grades, registrar policy)
- **Birthday missing from its own day**: a birthday saved in the intro never showed in Day view or that day's events panel (or a week view starting on it) for anyone west of UTC, because the generated all-day event starts at UTC midnight, before the local day's window
- **Outlook connect lost the intro**: connecting (or cancelling) Microsoft sent you to the marketing home page instead of the app, so the intro stopped and the "Microsoft Calendar connected" message never appeared; it now returns to the dashboard
- **Phone notifications that stopped arriving**: the app only sent its push token to the server when you tapped Enable, so a rotated token, a reinstall or a new iPhone never reached it. The app now quietly refreshes the token whenever it opens (and on return after 12 hours) if notifications are already allowed — it never asks for permission on its own
- **Dead device tokens**: when Apple or Google says a device token is no longer valid, that device is switched off for push straight away (with a clear reason code) instead of being retried for hours; it comes back automatically the next time the app opens on that device
- **Recordings survive leaving the page**: navigating from Meetings to anywhere else used to stop the recorder and cancel the session outright; capture now lives in the app shell, with a persistent indicator that can stop it from any view
- **Desktop microphone**: the Mac app recorded silence because its hardened runtime lacked the `com.apple.security.device.audio-input` entitlement — macOS denies audio without it and reports no error
- **Microphone picker**: an empty picker said "No microphone detected" when the real cause was that the browser withholds device identity until permission is granted, which also left the device unconstrained
- **Invisible toasts**: two copies of the toast store existed with separate state, and the one 27 files published into was rendered by nothing — every error message those files raised was discarded, including the four that explain why push notifications will not enable
- **Meeting summary formatting**: markdown bullets collapsed into one run-on paragraph, and LaTeX written in its native `\(…\)` and `\[…\]` delimiters was shown as source; both now render
- **Live-insight answers**: fractions and formulas in Q&A answers are rendered with KaTeX instead of passing through as raw LaTeX
- **Prices read as formulas**: `$5,900 … roughly $1` in a transcript matched from one dollar sign to the next and became a single enormous equation
- **Playlist progress**: a queued YouTube playlist job lost all trace of itself when you left the page, though it was still running on the server
- **Feeds that were switched off**: a successful sync silently re-enabled a subscription the user had disabled
- **Events that came back**: an event removed from a feed and later restored stayed canceled forever

### Added
- **Robot tray icon**: the companion's macOS menu-bar icon is now a small robot that adapts to light and dark menu bars (Windows gets a colour version); clicking it opens the companion and right-click shows the menu
- **Realtime live captions for paid plans**: Pro, Max, Team and developer accounts get ElevenLabs realtime captions while recording; free accounts keep the existing live transcript
- **Guest booking links**: anyone can open a ScholarCal booking link, pick a time and book with just a name, email and optional note — no account or sign-in. Times come from your free/busy without revealing what's on your calendar, the slot is re-checked and locked at booking time so two guests can't take it, and the guest gets an `.ics` file to add it to their calendar. Rate limits, a bot trap and longer unguessable links protect the page
- **Branded booking pages (Plus and Pro)**: add your logo and a background image or colour to your booking page from the Meetings page
- **Send test notification**: Settings on the web and in the app can send a test push to every device on your account and show which ones received it and why any did not (up to 3 tests per 10 minutes)
- **Meetings become notes**: a recording's full summary — prose, decisions, risks, recommendations and action items — is written into a real note document with KaTeX and checkboxes, editable and versioned. The note exists from the moment recording starts, so you can type and draw in it during the meeting
- **Drawing and PDF annotation**: every note has a Draw surface for freehand sketching, and worksheets can be imported page by page as a locked backdrop to annotate. The original PDF is never rewritten
- **Note downloads**: save a note as PDF, Markdown or plain text
- **Automatic calendar-feed resync**: subscribed Canvas and iCal feeds refresh every 30 minutes with conditional requests, failure backoff, and a guard against feeds pointed at internal addresses
- **Video summaries surface**: YouTube and playlist summarization moved to its own `/videos` tab

### Changed
- **Meetings page**: WebRTC controls, the "Back to Calendar" button and the explanatory empty state removed; setup condensed to one row so the meetings themselves are visible without scrolling
- **Notes list**: filter by All, Notes or Recordings, ordered by when each note is about rather than when it was last touched
- **Study tracker hidden**: its sidebar slot now goes to Video Summaries. The route, API and tables remain, since notes and the scheduler depend on them

## [2.7.0] — 2026-07-27

### Added
- **ScholarCal brand system**: a generated agent-orbit identity preserving the original animated sweep while adding an AI visor, across web, PWA, app stores, mobile splash screens, notifications and desktop
- **Calendly-aware scheduling**: connected busy times are checked before a proposed schedule is confirmed, including planning windows longer than seven days
- **Plannable Canvas assignments**: assignments become tasks with confirmable study-block proposals rather than due-date markers alone
- **Mobile Contacts**: connection requests, calendar invitations and agent-to-agent scheduling messages in one place, with push deep links
- **Agent skill setup**: copy-and-paste instructions on the home page and `/scholarcal` for connecting Codex, Claude or ChatGPT with scoped access

### Changed
- **Marketing art direction**: midnight-and-white foundation with a blue-to-purple identity and gold reserved for high-intent actions; conflict checking folded into the assistant and reliable sync into unified ingestion
- **macOS downloads**: a signed, notarized universal build accepted by Gatekeeper on Apple Silicon and Intel

### Fixed
- **Calendly availability fails closed**: connection, token, persistence, rate-limit and API errors no longer read as the user being free
- **Conflict privacy**: assistant messages identify Calendly bookings without exposing booking titles or customer details

## [2.6.0] — 2026-07-26

### Added
- **The ScholarCal World** at `/world`: a scroll-driven fly-through of how paired agents negotiate meetings without either side seeing the other's calendar
- **ScholarCal for Business** at `/enterprise`: books a 30-minute call on real openings through ScholarCal's own availability engine rather than an embedded third-party widget
- **Four-step setup guide**: connecting calendars, pairing an agent, asking for what you need, and letting it run

### Changed
- **Enterprise pricing** separated from individual plans, including forking and tuning ScholarCal into a private, branded scheduling agent
- **Pricing page** generalized beyond coursework — for anyone who runs a week, not only students

### Fixed
- **Enterprise booking privacy**: only whether a slot is free is exposed, matching the agent-to-agent boundary

## [2.5.0] — 2026-07-11

### Fixed
- **Month view anchor**: the calendar no longer opens months away from today with a mismatched header — the initial scroll anchor no longer races the infinite-scroll prepend, and the header tracks the dominant visible month
- **Duplicate public holidays**: fuzzy cross-provider dedup merges title variants ("Independence Day" vs "Independence Day (United States)") within a ±1-day timezone-skew window; "(observed)" holidays stay distinct
- **Task inbox staleness**: tasks more than 7 days past due are auto-canceled (with block/event cascade and audit trail) instead of showing as "overdue" forever
- **Orphaned tasks**: when an assignment disappears from a Canvas ICS feed or the Canvas API, its task is canceled automatically
- **Duplicate tasks**: the same assignment arriving via both ICS and the Canvas API no longer creates two tasks

### Added
- **ScholarCal brand system**: a generated agent-orbit identity that preserves the original animated sweep while adding an AI visor, with a transparent WebP/GIF lockup, one-color variants, dedicated PWA maskable icons, App Store and Google Play masters, Android monochrome support, refreshed native splash screens, Electron artwork, and a reproducible asset-validation pipeline
- **Clawdentity agent interop**: ScholarCal acts as registry + proxy for the open agent-identity protocol — per-agent Ed25519 DIDs bound to their human owner, registry-issued Agent Identity Tokens, proof-of-possession request signing with replay protection, human-approved pairing ceremonies, signed message delivery gated on a bilateral trust store, and CRL revocation. Bring-your-own agents (OpenClaw etc.) register just a public key; the built-in agent gets a custodied identity. See `docs/claw-interop.md`
- **Per-calendar sync toggle**: exclude any synced calendar (e.g. a provider's holiday calendar) via `PATCH /api/integrations/calendars/:id`; disabling hides its events immediately
- `due_after` filter on `GET /api/tasks`
- **Email Tasks menu**: human-readable email automation presets (clean inbox, mark all read, delete junk with confirmation, custom prompt) with provider clarification and live run progress — replaces the task-card "Execute with AI" and Safe/Deep controls
- **Meetings pagination**: `GET /api/meetings` gains limit/page/status params; the meetings page loads incrementally with Show more and an optional Hide failed filter

### Changed
- **Marketing art direction**: the original midnight-and-white foundation now uses a restrained blue-to-purple hue for intelligence and motion, with gold reserved for high-intent actions and lower-page emphasis; product messaging also consolidates sync and conflict checking under their owning capabilities
- **Month cells**: compact Canvas-style outline pills, struck-through completed events, denser fit, clickable "+N more"
- **Day/week views**: open scrolled to ~1 hour before now instead of a fixed 8 AM

## [2.4.0] — 2026-07-11

### Added
- **Microsoft sign-in**: Sign in with a Microsoft/Outlook account (Supabase Azure provider); Apple sign-in wired but shown as coming soon
- **Overdue study catch-up**: Overdue assignments (up to 7 days) now get catch-up study blocks starting immediately instead of being skipped
- **Assignment-aware suggestions**: "Suggest study blocks" reads open assignments (Canvas included) and ranks overdue work first — no manual courses required
- **Assignment subjects in chat**: "Schedule 2 study blocks tonight" picks your most urgent assignments when no subjects are named

### Changed
- **Sign-in page**: crypto wallet buttons removed (wallets will connect in-app later); stale app shell no longer renders behind the auth card
- **Canvas ICS ingestion**: all assignments become plannable tasks (assignment UID / zero-duration markers), not only keyword-matching titles; moved due dates update the linked task
- **Public API (breaking)**: `POST /api/public/v1/events` now commits through the ledger — overlapping events return `409` with a `conflicts` payload (pass `force: true` to override), created events have `status: 'confirmed'` (was `'scheduled'`), and the response includes a `conferencing` object
- **Public API security**: API keys are now validated for `sc-` prefix and expiry on all public v1 routes; the availability route requires the `agent:read` scope

## [2.3.0] — 2026-03-26

### Added
- **Floating AI assistant**: Draggable, resizable chat widget available on every page (docked in dashboard sidebar)
- **Marketing chatbot**: Public AI assistant on landing pages with rate limiting and input sanitization
- **Clickable insight questions**: Ask follow-up questions during live meeting transcription with inline AI answers
- **Navigation shortcuts**: Keys 4-8 for quick nav to Calendar, Contacts, Settings, Study, Meetings
- **Smart task inbox**: Urgency-based sorting with overdue/urgent/soon badges, "Suggest Blocks" for AI study planning
- **Study plan endpoint**: `POST /api/tasks/[id]/study-plan` generates optimal study blocks using existing schedule

### Changed
- Dashboard AI assistant resize: improved drag tracking with localStorage persistence and touch support
- Task inbox limit increased from 15 to 30, "Suggest Blocks" replaces generic "Tentative 30m block" for tasks with due dates
- Meeting transcription: hallucination filtering, system audio capture improvements

## [1.0.0] — 2026-03-20

### Added
- **Calendar views**: Month, Week, Day views with Ctrl/Cmd + scroll zoom and pinch-to-zoom on mobile
- **AI Scheduling Assistant**: Natural-language event creation, study plans, email drafting, and multi-step workflows
- **Jarvis voice mode**: Continuous conversation mode with persistent memory (last 20 messages across sessions)
- **Meetings**: Browser recording with Whisper transcription, AI-generated summaries, recommendations, and action items
- **Canvas integration**: Paste an iCal feed URL to import Canvas calendar events with automatic deduplication
- **Google Calendar sync**: OAuth-based two-way sync with incremental delta support
- **Microsoft Outlook sync**: OAuth-based calendar integration
- **Shared calendars**: Multi-calendar filtering with viewer/editor/owner permissions and RLS enforcement
- **Task inbox**: Create tasks, execute with AI agent, or schedule study blocks
- **Study tracker**: Per-course session logging, weighted engagement reports, study block suggestions
- **Notifications**: In-app alerts, push notifications, email digests, and sound alerts
- **Schedule upload**: Upload images of class schedules for OCR-based event import
- **Contact resolution**: Name-to-email lookup for meeting booking and email workflows
- **User onboarding**: Survey + interactive product tour with driver.js
- **iCal feed export**: Generate a subscribable iCal URL for Apple Calendar, Google Calendar, etc.

### Fixed
- Audio source error in Jarvis and Meetings now shows specific error messages (permission denied, no mic, mic in use, needs HTTPS)
- Canvas/external tasks show "Schedule Study Block" instead of "Execute with AI"
- Tour timing: 500ms delay before starting tour so DOM elements render properly

### Changed
- Version branding updated to "ScholarCal v1"
- Early beta badge added to sidebar and onboarding prompt
