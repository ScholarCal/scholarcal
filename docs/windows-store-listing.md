# ScholarCal Microsoft Store listing (en-us)

Copy for Partner Center → ScholarCal → submission → **Store listings → English (United States)**, **Properties**, **Age ratings** and **Submission options**. Keep the copy in step with scholarcal.com. Each limit noted here is the one Partner Center enforces.

## Product identity (from Partner Center)

| Field | Value |
| --- | --- |
| Store ID | `9MTMTTZCGVGV` |
| Store link | https://apps.microsoft.com/detail/9MTMTTZCGVGV |
| Package/Identity/Name | `ethanrxla.ScholarCal` |
| Package/Identity/Publisher | `CN=764CB0E9-4BAC-41CB-90B6-80C9BDC834E7` |
| PublisherDisplayName | `ethanrxla` |
| Package Family Name | `ethanrxla.ScholarCal_c8jts6q3rrzcy` |

These are set as the five `SCHOLARCAL_STORE_*` repository variables (see `docs/windows-store.md`). Never change the identity name or application ID after the first submission.

## Store listing

**Product name:** ScholarCal

**Short description**
> The calendar you and your AI agent both use. Plan your week from Canvas, Google Calendar and Outlook in plain language, record meetings for notes, and let an agent schedule for you. It asks before it writes.

**Description**
> ScholarCal is your personal AI scheduling agent. It puts your classes, deadlines and meetings in one calendar, finds time for what matters, and asks before it changes anything.
>
> PLAN
> • See Canvas assignments, Google Calendar and Outlook meetings side by side.
> • Ask in plain language: "Find two hours to study before Friday's exam." Review the suggested times, then confirm.
> • Set a default reminder, or an earlier alert for an exam or interview.
> • Share a booking link so guests can pick an open time without an account.
> • Undo the assistant's changes for seven days.
>
> REMEMBER
> • Record a lecture or call and get the transcript, a summary and action items.
> • Turn notes into study cards.
>
> DELEGATE
> • Use the built-in agent, or connect Claude, Codex, ChatGPT or your own agent through MCP or the REST API with scoped, revocable keys.
> • Pair with a contact: your agents trade available times without exposing either calendar, and you confirm the meeting.
> • Approve or decline agent actions in one tap.
>
> ON YOUR DESKTOP
> • The ScholarCal companion sits in your system tray, shows what's next and can start when you sign in to Windows. Turn that off anytime in Settings → Apps → Startup.
>
> ScholarCal connects to Google and Microsoft with OAuth. It never asks for your password, and disconnecting stops its access immediately. A free plan is available. Some features need ScholarCal Pro.

**What's new in this version**
> First release of ScholarCal for Windows on the Microsoft Store.

**Product features** (up to 20, 200 characters each)
1. One calendar for Canvas, Google Calendar and Outlook
2. Schedule in plain language; ScholarCal confirms before it writes
3. Meeting and lecture recording with transcript, summary and action items
4. Study cards generated from your notes
5. Booking links that guests can use without an account
6. Connect Claude, Codex, ChatGPT or your own agent over MCP or REST
7. Agent-to-agent scheduling that shares free times, not calendars
8. Desktop companion in the system tray
9. Seven-day undo for assistant changes
10. OAuth sign-in to Google and Microsoft; no passwords stored

**Search terms** (up to 7, 30 characters each)
`calendar`, `AI scheduling`, `Canvas calendar`, `student planner`, `meeting notes`, `Outlook calendar`, `AI agent`

**Copyright and trademark info:** © 2026 ScholarCal

**Additional license terms:** https://scholarcal.com/terms

**Developed by:** ethanrxla

**Screenshots** (Desktop, required: at least 1, up to 10, PNG, 1366×768 or larger; 1920×1080 recommended). Capture from the installed Store package, signed in to a demo account with sample data:
1. Month view with synced Canvas, Google and Outlook events
2. Assistant proposing a study plan with concrete times
3. A recorded meeting with summary and action items
4. Settings → Integrations with Google and Microsoft connected
5. The tray companion showing the next event

Optional: **Store logos** come from the package tiles; a 1:1 300×300 and a 2:3 (720×1080) poster art image can be added for better placement.

## Properties

| Field | Value |
| --- | --- |
| Category | Productivity (subcategory: none) |
| Privacy policy URL | https://scholarcal.com/privacy |
| Website | https://scholarcal.com |
| Support contact info | https://scholarcal.com/help |
| Product declarations | Check "This app has been tested to meet accessibility guidelines" only after testing. Leave the others unchecked. |
| System requirements | Minimum: Microphone (only for meeting recording). Internet connection required. |

## Age ratings (IARC questionnaire)

Choose the category **Productivity / Utility, not a game**. Truthful answers for the current app:
- User-to-user interaction or content sharing: **Yes** (paired agents exchange meeting proposals; booking links let guests pick times; agent messages between users).
- Shares the user's physical location: **No**.
- Digital purchases: **Yes** (ScholarCal Pro, bought on the web).
- Unrestricted internet access (web browser or search): **No**.
- Violence, sex, language, gambling, controlled substances: **No**.

The expected result is an IARC rating of 3+ / Everyone with interactive elements "Users Interact" and "In-Game Purchases"/"Digital Purchases". Review the result before accepting it.

## Pricing and availability

- Price: **Free**. Pro is sold on scholarcal.com. Microsoft's policy 10.8.7 lets a non-game app use its own payment system for digital goods.
- Markets: all markets, unless a market's legal requirements are a reason to exclude it.
- Visibility: **Public audience** and **Make this product available and discoverable in the Store** for launch, or **Private audience** for a first certification pass.

## Submission options → Notes for certification

> ScholarCal is a calendar and scheduling app. It needs an account.
>
> Test account: [email] / [password] (pre-loaded with sample calendars; no Google or Microsoft connection needed to review).
>
> Steps: launch ScholarCal → sign in with the test account → the dashboard shows the month view. Open the assistant (bottom right) and ask "Find an hour to study tomorrow" to see a proposal. The tray companion starts with the app.
>
> The microphone is used only when the user starts a meeting recording.
>
> Paid features (ScholarCal Pro) are bought on scholarcal.com; the app links out to the website, per Store policy 10.8.7.

**Restricted capability justification (`runFullTrust`):**
> ScholarCal is a packaged Win32 desktop app built with Electron. runFullTrust is required for every packaged Win32 app. It runs the main ScholarCal window and its bundled system-tray companion, which shows upcoming events and starts at sign-in through a declared windows.startupTask that the user can turn off in Settings → Apps → Startup. The app does not install drivers or services or change system settings.
