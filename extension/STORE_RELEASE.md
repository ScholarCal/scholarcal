# Chrome Web Store release

Publishing is a manual account action. The repository contains the extension
source and a reproducible production packaging command; it does not contain a
Chrome Web Store signing key or credentials.

## Release checklist

1. Deploy and smoke-test `https://scholarcal.com`, including the Notes,
   calendar, assistant, event-creation, meeting, extension-auth, entitlement, and weekly
   usage APIs. Confirm quota denials return HTTP 429 with
   `code: "USAGE_LIMIT_REACHED"` and one of the extension's allowlisted feature
   identifiers.
2. Apply all required Supabase migrations before testing the production
   extension.
3. Commit and push the exact reviewed source, then record its commit SHA. Do not
   package a dirty working tree or upload a ZIP that cannot be reproduced from
   a repository revision. Create the release tag only after the store artifact
   and version are final.
4. Update the manifest version. Chrome versions contain one to four numeric
   components and every uploaded release must have a higher version.
5. Run:

   ```sh
   npm run extension:package
   ```

   This runs all extension tests, builds a production-only manifest, checks
   JavaScript syntax and local dependencies, audits the package for common
   credential/debug artifacts, and writes:

   - `dist/extensions/scholarcal-chrome-v<version>-unpacked/`
   - `dist/extensions/scholarcal-chrome-v<version>.zip`
   - `dist/extensions/scholarcal-chrome-v<version>.zip.sha256`

   The production package narrows site access to HTTPS-only Canvas content-script
   matching plus exact ScholarCal and project-specific Supabase host permissions
   from `release.config.json`. It removes the redundant Canvas worker host
   permission. Tests and release documentation are not included.
   Record the commit SHA and the generated `.zip.sha256` value in the release
   notes. Verify the checksum again immediately before uploading:

   ```sh
   cd dist/extensions
   shasum -a 256 -c scholarcal-chrome-v<version>.zip.sha256
   ```
6. In `chrome://extensions`, enable Developer mode and load the generated
   `-unpacked` directory. Verify installation, the first-run disclosure, signed-out
   UI, and Canvas gating. If authenticated pre-store testing is necessary,
   temporarily add this unpacked build's ID to the production allowlist, test
   sign-in, sign-out, token refresh, Canvas injection, event creation, sync,
   Notes, assistant, recorder start/stop, and the first-party
   pricing handoff after a weekly limit, then remove that temporary ID after the
   permanent item ID is available. For the recorder smoke test, cross a
   one-minute rotation and stop immediately afterward; verify the stop succeeds
   without an empty/fake audio upload. Retry one real segment and confirm the
   durable segment claim returns the stored result without another transcription
   provider call or another quota charge. Confirm the handoff opens only
   `https://scholarcal.com/pricing?source=extension&feature=...`; it must not
   embed Stripe or request payment-provider host access.
7. Finish publisher registration, enable 2-Step Verification, and complete the
   dashboard's trader/non-trader verification. Prepare at least one 1280x800 or
   640x400 screenshot and a 440x280 small promotional tile using synthetic data;
   the validated ZIP already contains the required 128x128 product icon.
8. Upload the ZIP as a new item in the Chrome Web Store developer dashboard,
   but keep it as a draft. The new item supplies the permanent extension ID.
9. Set the production server variable to that exact ID and redeploy before a
   reviewer or tester attempts to sign in:

   ```text
   SCHOLARCAL_CHROME_EXTENSION_IDS=<chrome-web-store-item-id>
   ```

   Use a comma-separated list only while an explicitly approved test build must
   remain authorized. Remove temporary IDs before general release.
10. Set the Web Store item itself to free, then complete the store listing,
   privacy/data-use questionnaire, permission justifications, and reviewer test
   instructions. Describe the optional shared ScholarCal Plus/Pro subscription
   accurately; do not describe the extension as a paid download. Submit first
   to the smallest appropriate test distribution. After approval, install that
   Web Store build and test the complete authentication flow before changing
   distribution to Public.
11. After the Public listing is available, retain the server allowlist and set
   the public listing URL in production, then rebuild and redeploy the website:

   ```text
   SCHOLARCAL_CHROME_EXTENSION_IDS=<chrome-web-store-item-id>
   NEXT_PUBLIC_CHROME_EXTENSION_URL=https://chromewebstore.google.com/detail/scholarcal/<chrome-web-store-item-id>
   ```

   The public website intentionally shows a Coming Soon state until the URL is
   configured and the site is rebuilt. Never link the website to an unpacked ZIP.

Before publishing, deploy and verify the current `https://scholarcal.com/privacy`
page. Its Browser Extension section covers local authentication storage,
calendar and Canvas data, notes, AI conversations, and
user-consented audio/transcripts; the store disclosure answers must match it.

## Store listing draft

**Name:** ScholarCal

**Short description:** Plan, capture, and organize life in ScholarCal from any
Chrome tab.

**Category:** Productivity

**Detailed description:**

ScholarCal keeps your planning workspace close to whatever you are doing in
Chrome. Use a unified calendar, create events in connected writable calendars,
review and import notes, plan with the AI assistant, browse every note inside
the panel, customize your background, and record meetings or lectures using the
in-panel microphone and optional shared-tab audio.

Students can bring classes and Canvas deadlines into the same workspace.
Professionals can organize meetings, projects, and follow-ups. Friends and
families can keep appointments, routines, and shared plans in view. On Canvas
calendar pages, ScholarCal adds a scoped week view and lightweight event
markers without replacing or modifying Canvas data.

Sign in with an existing ScholarCal account. Calendar connections, notes,
assistant features, transcription, and sync are provided by the ScholarCal web
service and remain available from the main ScholarCal app. A ScholarCal account
is required. The extension is free to install and works with ScholarCal Free.
Optional Plus and Pro plans increase weekly allowances across the
ScholarCal browser extension, web app, and desktop app when you use the same
account.

Weekly allowances reset Monday at 00:00 UTC:

- Free: unlimited notes, 3 recorded meetings plus 120 transcription minutes,
  and 10 AI scheduling requests.
- Plus: unlimited notes, 8 recorded meetings plus 480 transcription minutes,
  and 60 AI scheduling requests. Plus is $3.99 per month or $39 per year.
- Pro: unlimited notes, 20 recorded meetings plus 1,800 transcription minutes,
  250 AI scheduling requests, and searchable meeting, notes and calendar
  history. Pro is $7.99 per month or $79 per year.

Meeting-count and transcription-minute allowances are tracked separately. If
you reach an allowance, you can wait for the weekly reset or open ScholarCal's
first-party pricing page to compare Plus and Pro. Checkout is not embedded in the
extension, and the extension does not receive card details.

**Single-purpose statement:** Help people plan, capture, and organize life in
ScholarCal without leaving their current Chrome tab, with optional Canvas tools
for students.

**Support:** `hello@scholarcal.com`

**Privacy policy:** `https://scholarcal.com/privacy`

## Plan and purchase disclosure draft

Use the same numbers everywhere the extension or its listing describes plans:

| Plan | Notes / week | Meetings / week | Transcription / week | AI scheduling / week | Price |
| --- | ---: | ---: | ---: | ---: | --- |
| Free | Unlimited | 3 | 120 minutes | 10 requests | Free |
| Plus | Unlimited | 8 | 480 minutes | 60 requests | $3.99/month or $39/year |
| Pro | Unlimited | 20 | 1,800 minutes | 250 requests | $7.99/month or $79/year |

All counters reset Monday at 00:00 UTC. The extension must rely on the server's
entitlement and usage result rather than maintaining authoritative limits in
local storage. A limit card may send only `OPEN_UPGRADE_PAGE` with an allowlisted
feature; the service worker constructs the exact first-party
`/pricing?source=extension&feature=...` URL. Do not add Stripe scripts, checkout
iframes, card fields, payment-provider hosts, or a `payments` permission to the
extension package. The subscription is attached to the ScholarCal account, not
to the extension installation.

## Permission justifications

| Permission | Reviewer-facing justification |
| --- | --- |
| `storage` | Keeps privacy consent, sign-in state, user preferences and cached custom backgrounds, an event cache, and unsaved note drafts in extension storage. |
| `sidePanel` | Displays the portable calendar, notes, assistant, recorder, event creation, and background preferences beside the active page. |
| `activeTab` | Reads the current tab after the user invokes the popup to offer a relevant quick action. |
| `scripting` | On a user action, reads selected text from the active tab for a note. |
| `alarms` | Refreshes the signed-in user's event cache on a bounded interval while the extension is installed. |
| Canvas site access (`content_scripts.matches`) | Detects Canvas calendar and assignment routes, renders the scoped Calendar enhancement, and opens the shared workspace. The service worker does not receive a redundant Canvas host permission. |
| `https://scholarcal.com/*` | Calls only the authenticated ScholarCal API endpoints needed by the visible extension workspace. |
| Exact project-specific Supabase origin | Refreshes the ScholarCal authentication session. The release packager replaces the development wildcard with the single origin in `release.config.json`. |
| `externally_connectable` ScholarCal origin | Allows only `https://scholarcal.com` to hand a session to the installed extension after the user initiates sign-in. |

## Privacy dashboard draft

- Use the single-purpose statement above.
- Select **No remote code**. All executable JavaScript is contained in the ZIP;
  API responses are treated as data and are not executed.
- Disclose personally identifiable information and authentication information
  for ScholarCal sign-in.
- Disclose website content and user-generated content: supported Canvas
  assignment/calendar details, calendar events, notes, custom background images, AI
  prompts, user-started audio, transcripts, and generated meeting artifacts.
- Do not claim that the extension collects general web history, location,
  health, financial, or payment data unless the implementation changes.
- State that an upgrade action opens the first-party ScholarCal pricing page.
  Checkout occurs outside the extension; the extension does not collect or
  store payment-card data. Do not select financial/payment data solely because
  ScholarCal's server returns the signed-in account's plan entitlement.
- Certify the Limited Use statements only after confirming the dashboard
  answers, deployed privacy policy, first-run disclosure, and package behavior
  are consistent.

## Reviewer notes draft

Provide a dedicated reviewer account with non-sensitive sample events and a
Canvas test tenant if Canvas-only behavior needs review. Provision that reviewer
account as **Pro** (internal tier `max`) before submission so every paid capability can be reviewed
without a purchase, trial enrollment, coupon, or production payment credential.
State the account's Pro status in the private reviewer instructions. Explain
that microphone
or shared-tab capture begins only after the user presses the recorder control and
approves Chrome’s media prompt when requested. Include exact sign-in, Canvas, Notes, event
creation, and recorder test steps; never put a production password in the ZIP or
repository.

Suggested test sequence for the dashboard:

1. Open the extension, read the first-run data disclosure, and press **Agree and
   continue**.
2. Press **Sign in with ScholarCal** and complete the production ScholarCal sign-in
   flow using the credentials supplied only in the dashboard instructions.
3. Open the side panel. Confirm that Calendar displays sample events, then create
   a synthetic event in the ScholarCal Personal calendar.
4. Select a preset background, upload a JPG/PNG/WebP image, reload, and confirm
   it persists. Reset with Midnight.
5. Open Notes, save a synthetic note, and read it inside the extension; load more notes to verify older pages.
6. Confirm the supplied account is shown as Pro in ScholarCal, then open
   Recorder, tick the box confirming everyone has given permission to be
   recorded, press Start recording, approve microphone access, record a short
   synthetic clip, and stop it. Recording does not start until that box is
   ticked. The reviewer account must have the Pro allowances above for this test.
7. Sign in to the supplied synthetic Canvas tenant, open its Calendar page, and
   confirm the scoped ScholarCal week plus assignment quick action.
8. Sign out from the extension and confirm account data is no longer displayed.

Store screenshots and promotional artwork should show only synthetic accounts
and data. Keep their editable sources outside the extension ZIP.

## Official Chrome references

- [Register and set up a publisher](https://developer.chrome.com/docs/webstore/register)
- [Publish an item](https://developer.chrome.com/docs/webstore/publish)
- [Complete privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)
- [Chrome Web Store program policies](https://developer.chrome.com/docs/webstore/program-policies/policies)
- [Supply listing images](https://developer.chrome.com/docs/webstore/images)
- [Provide reviewer test instructions](https://developer.chrome.com/docs/webstore/cws-dashboard-test-instructions)

## September 15, 2026 release candidate (0.2.0)

Existing draft item ID: `dlnojjgoogbklmehifhnhomgidbindjj`. Update this item rather
than creating another listing. Version 0.2.0 removes the Study tab, adds in-panel
note reading and full library pagination, adds account-synced image backgrounds
and bundled photo presets, and keeps recording behind an explicit
everyone-has-consented confirmation plus the browser's media permission. Failed
audio segments remain retryable while the panel stays
open; closing the panel can lose unsent audio. Notes retain rich formatting when
read, but equations currently show source and images show alt text; rich editing
is available in the web app.

Deploy the updated privacy page before submission. Verify an installed Chrome
build with the production account and exact extension ID before submitting.
Synthetic browser previews do not establish Chrome microphone permissions,
real transcription, provider-calendar writes, or end-to-end authentication.

## September 15, 2026 release candidate (0.2.1)

Version 0.2.1 restores connected Google and Microsoft calendars as Create-tab
targets after sign-in, refresh, and calendar changes. It also keeps the most
recent successful event cache visible while a refresh fails, rather than
replacing the calendar with an empty state. Validate both changes with a
signed-in account before submission.

## September 15, 2026 release candidate (0.2.2)

Version 0.2.2 adds a one-time calendar setup guide in the extension. It directs
new extension users to ScholarCal Settings → Integrations for Google, Microsoft,
and iCal setup, including the Canvas path: Calendar → Calendar Feed → copy the
link. Validate the guide on a fresh extension profile and confirm that its
Settings action opens the Integrations tab before submission.

## September 22, 2026 release candidate (0.2.4)

Version 0.2.4 brings the extension's core browser workflows up to parity with
ScholarCal: edit an opened note in the side panel, insert inline or display
LaTeX, review actionable notifications and invitations, manage friends, and
create events on Personal, shared, Google, or Microsoft calendars with selected
participants and a Google Meet, Teams, or Zoom request. Creation uses the
canonical event pipeline so reminders, conflict checks, invitations, provider
replicas, and conferencing receipts remain consistent with web and mobile.

## September 15, 2026 release candidate (0.2.3)

Version 0.2.3 makes the Calendar tab one scroll surface. Long current and
upcoming event lists, including the setup guide, now scroll together instead
of leaving lower events inaccessible.

Background sync requires migration `20260915160000_user_appearance.sql` and
`GET|PUT /api/appearance`. Custom images are private account data and must be
included in the website-content/user-content disclosure. The web and mobile
clients share the same background picker.
