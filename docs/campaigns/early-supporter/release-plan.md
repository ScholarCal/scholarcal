# ScholarCal early-supporter release plan

September 15, 2026. Implementation plan; completion requires the evidence below.

## Release sequence

1. Correct Stripe pricing and verify subscription cancellation.
2. Build the account-bound two-month Pro offer and test its whole lifecycle.
3. Improve the extension and add background customization.
4. Publish the verified extension and obtain its public Chrome Web Store URL.
5. Send the personalized offer from the business Gmail mailbox after billing, store, and opt-out checks pass.

The email can be reviewed now. It must not go out advertising unshipped extension behavior or inactive checkout/cancellation links.

## 1. Pricing and cancellation — first implementation milestone

### Observed

- `lib/billing/planCatalog.ts` already specifies Pro $3.99/month and Max $7.99/month. The owner confirmed annual prices of $39/year for Pro and $79/year for Max.
- `app/(marketing)/pricing/page.tsx` prefers amounts retrieved from the Stripe price IDs in the environment. A stale Stripe price can therefore override the intended catalog amount. A live Stripe audit subsequently confirmed all four configured production prices already match the corrected owner prices.
- Stripe Checkout, purchase-claim deduplication, provider entitlements, and webhooks already exist.
- Billing settings has Manage subscription wired to `/api/billing/portal`. Live portal cancellation configuration and resulting webhook behavior are not yet verified.
- Stripe CLI is not installed on this Mac. Vercel CLI authenticated successfully to the linked `scholarcal` project and listed production Stripe settings. No Stripe environment variables were present in `.env.local` during inspection. Production settings were securely retrieved for a read-only Stripe audit. All four Price IDs already target active live USD prices at $3.99/month, $39/year, $7.99/month, and $79/year; no Stripe or Vercel price mutation was necessary.
- A read of the live pricing HTML surfaced $3.99/$7.99 and $39/$79 amounts, which agrees with the latest owner instruction. The repository fallback prices were stale instead. No Chrome Web Store URL appeared on that page.

### Work

- Inspect the authenticated Stripe account and distinguish test and live modes. Confirm the intended Pro and Max products, currency, intervals, amounts, and active price IDs.
- Reuse matching prices; otherwise create USD Prices at Pro 399 cents/month or 3900 cents/year and Max 799 cents/month or 7900 cents/year under the appropriate Products. Do not silently migrate current subscribers to new prices.
- Use Price IDs for Checkout (`STRIPE_PRICE_PRO_MONTHLY`, `STRIPE_PRICE_MAX_MONTHLY`); Product IDs alone cannot configure the existing checkout flow.
- Update the linked Vercel environment with the appropriate Price IDs and validate the existing secret key and webhook signing secret. Keep live credentials out of preview/test deployments and logs. Redeploy and verify visible pricing agrees with actual checkout.
- Install the official Stripe CLI when configuring/testing webhooks; CLI login is account access, not a substitute for the deployed server credentials.
- Verify Stripe portal supports cancellation during the trial and paid period. Provide an obvious Manage / Cancel subscription action on trial accounts as well as paid accounts. Cancellation during trial must prevent the first charge; period-end cancellation must preserve already-paid access through the displayed date.
- Preserve App Store-specific management links and prevent a Stripe offer from creating a second subscription for an active App Store/Stripe subscriber.
- Harden portal return URL and database-error handling consistently with Checkout before relying on it as the campaign cancellation route.

### Acceptance evidence

Test-mode checkout shows exactly the intended monthly amount; portal cancellation prevents renewal; signed webhook events update the authoritative entitlement; app and extension display the same plan and expiry. Cancellation works without contacting support or deleting the account. Verify failed and duplicate webhooks, trial cancellation, paid cancellation, and expired access.

## 2. Accept-offer checkout

- The email's Accept offer button opens a first-party offer page. A GET or link scanner must never enroll a user.
- Authenticate the intended account and validate eligibility server-side against a fixed campaign audience, prior redemption, and existing subscriptions. Forwarded links must not allow unrelated accounts to redeem.
- Display: two months free, payment method required, then $3.99 USD/month plus applicable tax, automatic renewal, exact first-charge date, and cancellation instructions. Require the customer's affirmative Checkout acceptance.
- Start the offer on acceptance, not on email delivery. Compute two calendar months with a defined timezone/month-end policy; do not silently substitute 60 days. Ensure delayed or abandoned Checkout cannot shorten the promised period.
- Keep the offer claimable for one full calendar month after campaign delivery, through 11:59 p.m. Eastern on the matching date in the following month. Generate the fixed expiry only when the send date is known.
- Bind the offer to the existing atomic purchase-claim flow. Opening a regular checkout before an offer checkout must not accidentally reuse a no-trial session. Record one redemption per account/campaign with database-enforced uniqueness.
- Grant trial access only from verified Stripe subscription/webhook state. Do not pre-grant an admin entitlement or trust the browser's success redirect.
- Configure and verify trial-ending reminders showing the date, renewal amount, and a direct manage/cancel link. A user who unsubscribes from marketing still needs essential subscription notices.
- Exercise test clocks or equivalent test-mode lifecycle verification through acceptance, cancellation, trial expiry, first invoice, failure, and duplicate redemption.

Reference: [Stripe free trials](https://docs.stripe.com/payments/checkout/free-trials), [Stripe customer portal](https://docs.stripe.com/customer-management).

## 3. Extension workspace and recording

### Notes and navigation

- Remove the Study tab, its background requests, timers, navigation bindings, and obsolete listing/reviewer instructions. Keep event creation and AI scheduling available.
- Replace `OPEN_SCHOLARCAL_PAGE` in note opening with an in-panel editor backed by the authenticated notes API. Load and save the existing rich document format without flattening blocks, dropping formatting, or overwriting newer edits.
- Remove the current `.slice(0, 8)` presentation cap and implement stable server pagination/search. Merely removing the client cap is insufficient if the API also returns a limited page.
- Give the notes list its own scrollable region while keeping the selected note editor mounted. Preserve unsaved content, selected note, and list scroll position when fetching more notes or changing tabs. On narrow panels, use list/editor navigation with reliable back-state restoration.
- Verify editing and saving old notes, paginating beyond multiple pages, account isolation on sign-out, empty notes, long documents, network errors, and concurrent edits. Ensure note clicks never open a website tab.

### Recorder

- The existing recorder already uses MediaRecorder inside the side panel. Improve that path: microphone/shared-tab selection, pause/resume, stop, upload retry, transcript display, and saved-note access remain in the extension.
- Keep the recording-consent checkbox. Pair it with intentional Start recording, browser microphone/tab permission, a visible recording indicator, and a short notice about recording/transcription and permitted use.
- Preserve the consent acknowledgement in the client/server capture contract and update the relevant spec and regression tests with the final interaction.
- Lecture recording permission is not universal. FAU allows specified lecture recordings for specified uses, but distinguishes lectures from other classroom activities and limits publishing. Do not tell all extension users that every lecture/conversation can be recorded by default.
- Verify one-minute chunk boundaries, immediate stop after rotation, pause during rotation, interrupted uploads, duplicate chunks, side-panel closure, worker suspension, sign-out, denied permissions, empty audio, and quota exhaustion. Save/finalize partial work and clearly explain any lifecycle limit; never silently continue capturing.

Reference: [FAU lecture-recording guidance](https://www.fau.edu/provost/documents/gc-memo-recording-july-2021-definitions-faq.pdf).

## 4. Custom backgrounds

- Add Appearance settings for ScholarCal's web workspace and extension: preset gallery, image upload, focal position, dim/blur controls, and reset to default. Assume account-level selection should follow the user across both surfaces.
- Accept decoded raster images with explicit size/dimension limits; reject unsupported or malformed files. Resize and strip metadata server-side. Use private user-owned storage, ownership policies, bounded storage usage, and safe replacement/removal.
- Keep event, notes, editor, dialog, and recorder surfaces readable over every background. Respect reduced motion; initial presets should be still images.
- Curate a small set of landscapes/textures from a source with a usable license, such as Unsplash, after reviewing each asset. Preserve creator/source/license records and attribution in an asset manifest. No preset assets have been downloaded or selected yet.
- Cache authorized assets appropriately for extension use without exposing private uploads or expanding host permissions unnecessarily. Verify reload, cross-device settings, offline fallback, sign-out/account switching, huge files, and broken-image recovery.

Reference: [Unsplash license guidance](https://help.unsplash.com/en/articles/2612315-can-i-use-unsplash-images-for-personal-or-commercial-projects).

## 5. Chrome Web Store release

- Refresh `extension/STORE_RELEASE.md`: it currently mentions Study and stale allowance numbers. Use the authoritative plan catalog and actual shipped behavior.
- Test the production extension's authentication, event creation, in-panel notes and recording, and backgrounds. Update disclosures and minimal permissions to match actual data handling.
- Package a clean, reviewed revision using `npm run extension:package`; retain version, commit, ZIP, and checksum. The current checkout contains unrelated ongoing work, so a release must be isolated from it.
- Prepare current-logo screenshots and promotional assets from the real ScholarCal interface; complete publisher setup, listing, privacy answers, and reviewer instructions. Upload the versioned artifact, obtain the permanent extension ID, and submit for review.
- Set `SCHOLARCAL_CHROME_EXTENSION_IDS` to the actual item ID and verify store-installed sign-in. Once public, set `NEXT_PUBLIC_CHROME_EXTENSION_URL` to the verified listing and redeploy the website.
- Keep the campaign copy at “coming soon” until the public listing is verified. A later campaign may use the exact public listing URL after approval.

Reference: [Chrome Web Store publishing](https://developer.chrome.com/docs/webstore/publish).

## 6. Business Gmail campaign

- Send as `ScholarCal <hello@scholarcal.com>` through the real Google Workspace Gmail account with authorized send access. Keep the application's existing personal-mail connection separate unless the owner explicitly chooses otherwise.
- Verify sender authentication and reply routing. The previous send-only Resend key does not provide Gmail access.
- Send individually with HTML and plain-text alternatives; personalize from stored names. Never expose the recipient list through To/CC.
- Build the reviewed audience from real users after identifying owner/testing exclusions and resolving missing names. Do not count 33 accounts as 33 eligible recipients.
- Implement signed, no-login unsubscribe links, human confirmation, RFC 8058 one-click POST, and global suppression. Include the sender identity and postal footer; recheck suppression immediately before each send.
- Keep a durable per-recipient send ledger and idempotency. Account for Gmail send timeouts without blindly retrying a possibly delivered message. Capture bounces/replies and suppress as appropriate.
- Verify no template fields remain and every offer/store/unsubscribe link works. Send the final campaign only after all dependencies above are live.

Reference: [Gmail sender guidelines](https://support.google.com/mail/answer/81126).

## Engineering workflow

For each implementation milestone: read relevant protected-surface notes; assign/update requirement IDs and acceptance-matrix entries; add focused failing tests; implement; verify; record evidence in capabilities.yaml. Keep billing, extension, appearance, and campaign changes separately reviewable. Nothing in this planning document marks those features complete.
