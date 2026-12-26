# ScholarCal TestFlight release runbook

The iOS app is a Capacitor 8 client for iPhone and iPad. Its bundle ID is
`com.scholarcal.app`, its Apple team is `KC39RL5C7W`, and the first TestFlight
version is `1.0` build `3`. Release archives use production APNs and the public
API at `https://scholarcal.com`.

## Invitation actions for version 1.0 build 29

Build 29 is prepared in all six Xcode configurations. This change does not upload a build.
Keep the recorded highest accepted upload at 27 until a newer upload is confirmed.
Before archiving, check App Store Connect for intervening uploads. Follow the build-number
procedure below if 29 is already taken.

Verify [ACC-NTF-027-01 through 04](./spec/acceptance-matrix.md) on a physical iPhone
with a second account sending real invitations. Check both cold and warm launches,
including untimed Accept, Reschedule and Modify. Verify the same controls in the web
and phone bells. The sending service must also use the updated APNs presentation rules.

## Historical status as of 2026-12-11 — next upload was build 26

- **Build numbers.** Builds 21–25 were archived on the owner's Mac with
  `CURRENT_PROJECT_VERSION=<n>` on the `xcodebuild` command line
  (`~/scholarcal/.archives/ScholarCal-21..25.xcarchive`; build 25 uploaded
  2026-11-21 23:24 EST) while the project itself still said 13 for the app and 4
  for both extensions. The project now carries **build 26, version 1.0** for
  App, NextEvent and ReminderNotification in Debug and Release (IOS-019), so an
  archive needs no override. If App Store Connect already shows a build above 25
  for version 1.0, raise all six `CURRENT_PROJECT_VERSION` lines and
  `HIGHEST_UPLOADED_BUILD` in `lib/native/iosReleaseBuild.test.ts` before
  archiving. After every accepted upload, raise both again.
- **Privacy manifests.** The app and the NextEvent widget extension both read
  app-group `UserDefaults` (`ScholarCalIntents.swift`), so each bundle declares
  `NSPrivacyAccessedAPICategoryUserDefaults` with reason `1C8F.1`.
- **Release contents for build 26** (native code ships only in a new build; the
  server parts go live when each PR merges to `main`):
  - Already on `main` since build 25: time options to pick in Ask ScholarCal
    (#100, AST-008..010).
  - #110 — iPhone stays signed in after reopening; Sign out / Delete account
    clear delivered notifications (IOS-017, IOS-018, NTF-023). Mobile only.
  - #114 — push when an agent job ends, the agent-job result sheet, and the
    approval Live Activity with Approve / Decline on the Lock Screen and in the
    Dynamic Island (DEV-041..043). Server + mobile + Swift.
  - #116 — server-stored assistant chats, Past chats / New chat on the iPhone
    (AST-031..033). Server + mobile; needs migration
    `20261210120000_assistant_chat_sessions.sql` applied before merge.
- Build from `main` only, after those PRs are merged
  (`docs/runbooks/ios-device-builds.md`).

### What to Test (build 26)

> Build 26:
> • Stay signed in: close the app for an hour or more, turn on Airplane Mode,
>   reopen — you should see "Waiting for a connection…", not the sign-in
>   screen, and be signed in once you reconnect.
> • Sign out from Settings: delivered ScholarCal notifications disappear and no
>   new reminders arrive.
> • Ask ScholarCal: tap the clock for Past chats, reopen one and continue it,
>   start a New chat (pencil), delete a chat, and Clear all chats. Chats also
>   appear on scholarcal.com.
> • Agent jobs: send a job to a computer from the desktop app; when it
>   finishes you get "✅ … finished" — tap it to see the result.
> • Approvals: when an agent asks for approval, the Lock Screen / Dynamic
>   Island shows Decline and Approve; either opens the request in the app.
> • Countdown banner, Control Center controls (Record, Ask / Schedule, Next
>   event) and Shortcuts still work as in build 25.
> Report anything that signs you out, a missing notification, or a chat that
> does not reopen.

## Status as of 2026-08-24

- **§1 Repository gate — passing.** `npm run mobile:release:check` succeeds:
  mobile config and product-ID parity verified, mobile/native/billing tests
  green, Capacitor bundle rebuilt and synced, unsigned Xcode Release build
  succeeds.
- **§3 Vercel variables — set.** All ten `APPLE_IAP_*` production variables
  exist. `ANTHROPIC_API_KEY`, `AGENT_RANKER_ENABLED` and
  `AGENT_RANKER_PROVIDER` were added separately on 2026-08-16.
- **§2, §3 App Store Connect, §4 archive and upload — outstanding.** All of it
  needs the Apple account: identifiers, the app record, the subscription group
  and its four products, the archive, the upload, the groups, and Beta App
  Review submission.

### External tester candidates

The tester list is kept out of the public repository.

## 1. Repository gate

Run the release check from a focused release commit:

```sh
npm run mobile:release:check
```

The command verifies public mobile configuration and product-ID parity, runs the
mobile/native/billing tests, rebuilds and synchronizes the Capacitor bundle, and
performs an unsigned Xcode Release build. It does not create certificates,
change App Store Connect, install on a device, or upload a build.

Never put Apple private keys, passwords, root-certificate payloads, Supabase
service credentials, or an App Review password in a `VITE_` variable or the
repository.

## 2. Apple identifiers and app record

In Certificates, Identifiers & Profiles, verify the explicit App ID
`com.scholarcal.app` has Push Notifications, Associated Domains, and Sign in
with Apple enabled. In Xcode, sign in to team `KC39RL5C7W`, keep automatic
signing enabled, and verify Apple Development and Apple Distribution identities.

Create the App Store Connect record with:

| Field | Value |
| --- | --- |
| Platform | iOS |
| Name | ScholarCal |
| Primary language | English (U.S.) |
| Bundle ID | `com.scholarcal.app` |
| SKU | `scholarcal-ios` |
| Primary / secondary category | Productivity / Education |
| Privacy policy | `https://scholarcal.com/privacy` |
| Support | `https://scholarcal.com/contact` |

Complete the current age-rating questionnaire truthfully, declare that the app
does not track users, and publish App Privacy answers matching the bundled
privacy manifest: name, email, phone, user ID, device identifier, purchase
history, other user content, audio, product interaction, contacts, emails or text
messages, photos or videos, customer support, and other usage data. All are linked to
the account for app functionality; product interaction is also used for
analytics.

## 3. StoreKit products and server

The Account Holder must accept the Paid Applications Agreement and finish tax
and banking setup. Create subscription group `ScholarCal Membership` with the
localized display name `ScholarCal Plans`. Do not enable Family Sharing.

| Level | Product ID | Duration | Launch price | Display name |
| --- | --- | --- | --- | --- |
| 1 | `com.scholarcal.max.monthly` | 1 month | USD 7.99 | ScholarCal Pro Monthly |
| 1 | `com.scholarcal.max.annual` | 1 year | USD 79.00 | ScholarCal Pro Annual |
| 2 | `com.scholarcal.pro.monthly` | 1 month | USD 3.99 | ScholarCal Plus Monthly |
| 2 | `com.scholarcal.pro.annual` | 1 year | USD 39.00 | ScholarCal Plus Annual |

Use the nearest Apple price point if an exact value is unavailable and enable
all storefronts. Product ids keep the internal keys (`pro` = Plus, `max` = Pro);
only display names change. Plus description: “More AI scheduling, notes,
meetings, and transcription.” Pro description: “Highest limits for AI
scheduling, notes, meetings, and transcription.” Use a monthly-plan Settings screenshot for both
monthly products and the annual view for both annual products.

Set both Version 2 App Store Server Notification URLs to:

```text
https://scholarcal.com/api/billing/app-store/notifications
```

Set these server-only Vercel Production variables and redeploy:

```env
APPLE_IAP_PRO_MONTHLY=com.scholarcal.pro.monthly
APPLE_IAP_PRO_ANNUAL=com.scholarcal.pro.annual
APPLE_IAP_MAX_MONTHLY=com.scholarcal.max.monthly
APPLE_IAP_MAX_ANNUAL=com.scholarcal.max.annual
APPLE_IAP_BUNDLE_ID=com.scholarcal.app
APPLE_IAP_APPLE_ID=<numeric App Apple ID>
APPLE_IAP_ROOT_CA_BASE64=<comma-separated DER certificate base64>
APPLE_IAP_ENVIRONMENT=production
APPLE_IAP_ALLOW_SANDBOX=true
APPLE_IAP_SANDBOX_REVIEW_USER_IDS=<synthetic ScholarCal review user UUID>
```

Use current Apple G2/G3 root certificates from Apple PKI. Send Apple's test
notification after deployment and verify it is accepted exactly once. The
allowlist must contain only the synthetic review user; ordinary TestFlight
accounts do not receive production paid access from sandbox purchases.

## 4. Device, archive, and TestFlight

Connect an unlocked iPhone with a data-capable cable, accept Trust prompts, and
enable Developer Mode for the direct Xcode run. Verify email, Apple, and Google
sign-in; personal and shared calendar targeting; push registration; meeting
permission; plan loading; sandbox purchase; restore; and account deletion.

Archive the generic iOS Device target in Release with Xcode Organizer. Confirm
version `1.0`, the build number from the status section above (every target
must show the same one), team `KC39RL5C7W`, production APNs, and bundle ID
`com.scholarcal.app`. For a command-line IPA export, use
`ios/App/ExportOptions.plist`; it preserves the build number and lets automatic
signing select the App Store distribution profile. Validate and upload through
Organizer. Increment the build number before every subsequent accepted upload.

Create internal group `ScholarCal Team` first and smoke-test the processed
build. Then create external group `ScholarCal Friends`, cap its public link at
100 testers, enable automatic notification, and submit the build for TestFlight
Beta App Review.

Beta description:

> ScholarCal combines calendars, tasks, notes, shared calendars, meeting
> capture, reminders, and an AI scheduling assistant in one focused workspace.

What to test:

> Test sign-in, integrations, personal and shared calendar targeting, tasks,
> notes, assistant scheduling, meeting capture, push reminders, plan display,
> sandbox purchase, and restore. Report sync delays, incorrect calendar targets,
> broken links, or notification failures.

Review notes must provide the synthetic ScholarCal email/password credentials,
direct the reviewer to Settings → ScholarCal plans, explain that TestFlight
purchases are no-charge sandbox transactions, and describe the Meetings consent
step before microphone capture.

After a review window, remove the synthetic UUID from the sandbox allowlist,
expire only its provider row marked `sandbox_review_entitlement=true`, merge a
cleanup timestamp and reason into its metadata, call
`refresh_effective_billing_tier`, and assert the account returns to `free`. Keep
the audit row; never delete billing history.
