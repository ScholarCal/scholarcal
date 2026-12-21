# App Store billing release runbook

ScholarCal's iPhone and iPad builds use StoreKit 2 for digital subscriptions. Apple Pay is not used for subscription checkout. Stripe remains the commerce provider for the web, Chrome extension funnel, and directly distributed desktop build; both providers write into `billing_provider_subscriptions`, so one signed-in ScholarCal account receives one logical paid entitlement: Plus (internal tier `pro`) or Pro (internal tier `max`). Product IDs and server tiers keep the internal keys; only the names users see are Plus and Pro.

## Security boundary

The native bridge starts a StoreKit purchase with the authenticated Supabase user UUID as Apple's `appAccountToken`. It returns Apple's JWS transaction to the ScholarCal API and deliberately leaves the transaction unfinished. The API then:

1. verifies the JWS certificate chain, bundle ID, App Apple ID, environment, and signature with Apple's official App Store Server Library;
2. requires an auto-renewable subscription and a server-configured product ID;
3. requires the signed `appAccountToken` to equal the authenticated Supabase UUID;
4. atomically binds the original Apple transaction ID to that user and updates the provider-neutral entitlement; and
5. lets the native app finish the StoreKit transaction only after the server succeeds.

Client-supplied tier, plan, price, dates, and renewal state are never accepted. Private Apple credentials and root certificates stay on the server. Interrupted server syncs remain in `Transaction.unfinished` and are delivered again.

Before presenting StoreKit, the native settings UI loads the account's effective provider-neutral entitlement and performs a second fail-closed preflight immediately before purchase. An active Stripe, administrator-assigned, or other non-App-Store paid plan is honored without presenting a duplicate Apple purchase. StoreKit prices always come from the localized `Product.displayPrice`; a missing product is unavailable rather than replaced with a hard-coded USD price. Restore remains available independently of current provider state.

`POST /api/billing/app-store/notifications` accepts App Store Server Notifications version 2. It verifies both the outer notification JWS and nested transaction/renewal JWS, deduplicates on Apple's signed `notificationUUID`, and applies only monotonic subscription periods so an old refund cannot overwrite a newer renewal.

The iOS app refreshes `Transaction.currentEntitlements` when an authenticated app session starts and observes `Transaction.updates` for renewals and interrupted purchases. The native transaction is finished only after the server accepts the signed transaction. Settings can present Apple's subscription-management sheet; Mac Catalyst and iOS-on-Mac builds avoid that unsupported sheet and direct the user to manage subscriptions in the Mac App Store.

## App Store Connect setup

1. Create one auto-renewable subscription group for ScholarCal.
2. Add four products. The IDs are configurable, but the recommended IDs are:

   - `com.scholarcal.pro.monthly`
   - `com.scholarcal.pro.annual`
   - `com.scholarcal.max.monthly`
   - `com.scholarcal.max.annual`

3. Set the launch prices to match the shared catalog (`PLAN_CATALOG` in
   `lib/billing/planCatalog.ts`) — Plus (`com.scholarcal.pro.*`) monthly $3.99
   and annual $39.00, Pro (`com.scholarcal.max.*`) monthly $7.99 and annual
   $79.00 (using Apple-equivalent price points/localized storefront prices
   where an exact tier is unavailable). Use the display names "ScholarCal Plus"
   and "ScholarCal Pro" for the `pro` and `max` products respectively. Complete localizations and tax/banking agreements,
   add the required review screenshot and subscription disclosures, and submit
   the products with the app version. The native UI always displays StoreKit's
   localized `displayPrice`, never a client-asserted purchase price.
4. In App Store Connect, set the App Store Server Notifications production URL to `https://scholarcal.com/api/billing/app-store/notifications` and choose version 2.
5. Configure the narrowly scoped App Review sandbox path described below. Ordinary sandbox rows deliberately do not activate production entitlements.
6. Copy the numeric Apple ID from App Information into `APPLE_IAP_APPLE_ID`. This is not the bundle ID.

The four `VITE_APPLE_IAP_*` variables are public product identifiers compiled into the native web bundle. They must exactly match the four server-side `APPLE_IAP_*` values. Do not put an issuer ID, `.p8` key, private key, shared secret, or service-role key in a `VITE_` variable.

## Apple root certificates

Download the current Apple root certificates from [Apple PKI](https://www.apple.com/certificateauthority/). Apple's library expects DER bytes. Base64-encode each downloaded `.cer` file and join the values with commas:

```sh
base64 -i AppleRootCA-G2.cer | tr -d '\n'
base64 -i AppleRootCA-G3.cer | tr -d '\n'
```

Set the joined value as `APPLE_IAP_ROOT_CA_BASE64`. The API returns `503` and grants nothing if the root certificates, product catalog, bundle ID, or production App Apple ID are missing or invalid. Online certificate revocation and expiration checks are always enabled.

The current implementation verifies device and notification JWS values and therefore does not need an App Store Connect In-App Purchase `.p8` key. Add those server API credentials only if a later reconciliation job calls the App Store Server API.

## Production App Review sandbox path

Apple reviews the production binary with sandbox StoreKit transactions. Create a
dedicated synthetic ScholarCal account for review, record its exact Supabase auth
UUID, and set both server-only values immediately before submitting:

```env
APPLE_IAP_ALLOW_SANDBOX=true
APPLE_IAP_SANDBOX_REVIEW_USER_IDS=2f1df4a2-1669-4e34-92c2-587df648ef18
```

The allowlist accepts only comma-separated UUIDs and fails server configuration
closed if an entry is malformed or sandbox verification is disabled. A sandbox
transaction is projected onto a production provider row only after Apple JWS
verification, product validation, and exact signed `appAccountToken` matching.
The row keeps Apple's finite signed period and is marked with
`sandbox_review_entitlement=true`, `sandbox_review_source_environment=sandbox`,
and `sandbox_review_policy=exact_user_allowlist`. Purchase, restore, refresh,
unfinished transaction delivery, and version 2 notifications all use this same
mapping. Every other sandbox transaction remains non-entitling.

Use a synthetic review user only; never add a customer or staff account. Give
App Review credentials for that same account, configure Apple's sandbox
notification URL, and confirm purchase, restore, expiration, and refund behavior
before submission. Do not place this UUID in a `VITE_` or `NEXT_PUBLIC_` value.

Immediately after review:

1. remove the UUID from `APPLE_IAP_SANDBOX_REVIEW_USER_IDS` and redeploy;
2. find production App Store rows for that user whose metadata contains
   `sandbox_review_entitlement=true`, set their status to `expired`, and append a
   cleanup timestamp/reason to metadata using a service-role operator script;
3. call `refresh_effective_billing_tier` for the review user and confirm the
   effective tier is `free`; and
4. retain the marked rows for billing audit rather than deleting them.

Removing the environment variable prevents future promotion but does not revoke
an already persisted finite period, so the explicit cleanup is required.
In the controlled service-role script, select only rows matching the review user,
`provider=app_store`, `environment=production`, and the metadata marker above;
update those rows to `status=expired` while merging (not replacing) their existing
metadata, then invoke `refresh_effective_billing_tier` and assert its result is
`free`. Stop and investigate instead of bulk-updating if any selected row lacks
the review marker.

## Build and test

After installing dependencies and setting the four mobile product IDs:

```sh
npm run mobile:typecheck
npm run mobile:sync
npm run mobile:open:ios
```

The local `@scholarcal/capacitor-storekit` package supports iOS 15 or later and
uses Capacitor 8 and StoreKit 2. That runtime baseline is separate from Apple's
current submission toolchain: the release archive must be built with Xcode 26
and the iOS 26 SDK. Run `npm run mobile:doctor:ios` before opening the release
project; it also verifies the required macOS and Swift versions. Use a Sandbox
tester or TestFlight for an end-to-end test; an Xcode `.storekit` local
transaction uses the Xcode signing environment and is intentionally rejected by
the production/sandbox server verifier.

Test these cases before submission:

- purchase each monthly and annual product;
- cancel the sheet and verify no entitlement changes;
- Ask to Buy/pending transaction;
- interrupted API request, followed by an unfinished-transaction retry;
- restore after reinstall while signed into the same ScholarCal account;
- attempt restore while signed into a different ScholarCal account (must fail closed);
- renewal, billing retry, grace period, expiration, refund, refund reversal, and upgrade/downgrade notifications;
- replay the same notification UUID (must be a no-op);
- deliver the same notification while its first worker is still processing (must return `503` so Apple retries);
- verify Stripe-paid accounts unlock the same features without prompting for a second purchase.
- delete-account warning explains that deleting ScholarCal does not cancel an Apple subscription.

## External release blockers

Code alone cannot complete these App Store Connect steps:

- create and approve the four in-app purchase products and subscription group;
- supply the final product IDs, prices, localizations, review screenshot, agreements, and numeric App Apple ID;
- download and configure the current Apple root certificates;
- configure the version 2 production/sandbox notification URLs;
- sign and archive the app with the production team/profile; and
- provide App Review with a working account and review notes that explain purchase and restore.

Before submission, configure and smoke-test either an isolated review backend or
the exact synthetic-user production exception above. Never enable sandbox access
globally or add a real account to the review allowlist.

Ask-to-Buy claims are retained without time-based recycling after StoreKit reports
`pending`; a verified `Transaction.updates` payload closes the claim. If Apple
never emits a final transaction (for example, an abandoned family approval),
support must verify the App Store state before an operator releases the claim.

There is no authenticated application endpoint for operator release. After
verifying in Apple/App Store records that no purchase completed or remains
actionable, invoke the service-role-only RPC from a controlled support script:

```ts
const { data, error } = await admin.rpc('operator_release_pending_app_store_claim', {
  p_user_id: '<supabase-user-uuid>',
  p_operator_ref: '<support-operator-or-on-call-id>',
  p_reason: 'Ask-to-Buy request has no terminal Apple transaction after investigation',
  p_evidence: 'Support case SC-1234; Apple transaction lookup checked at 2026-07-15T12:00:00Z',
})
```

The RPC rejects normal/open/finite claims, takes the same per-user advisory lock
as purchase creation, and requires a 20-character minimum reason and evidence.
It records the operator, evidence, prior infinite lease, and reason in the
append-only `billing_purchase_claim_operator_audit` table. Never expose the
service-role key in a browser, mobile binary, support ticket, or shell history.

Run the database migrations before deploying the API. Do not expose the StoreKit purchase UI in a release until the migration, server environment, products, and notification endpoint are all live; the current server code fails closed until they are.
