# ScholarCal launch monetization

Status: launch proposal implemented July 15, 2026. Revisit the limits after
four complete weeks of production telemetry; do not tune them from anecdotes.

## Product model

ScholarCal has one account subscription. The Chrome extension, web app, direct
desktop app, and App Store app are clients of the same account entitlement; the
extension is not a separate product or add-on.

Users see three plans: Free, Plus and Pro. The internal tier keys stay `free`,
`pro` (sold as **Plus**) and `max` (sold as **Pro**); Stripe price variables,
App Store product IDs, checkout parameters and database tiers keep the internal
keys. Team tiers (`team_pro`, `team_max`) inherit Plus and Pro. The numbers
below mirror `PLAN_CATALOG` in `lib/billing/planCatalog.ts`, which is what the
server enforces and what the pricing page renders; change them there first.

| Plan (internal key) | Monthly | Annual | New notes / week | Recorded meetings / week | Transcription / week | AI scheduling calls / week |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Free (`free`) | $0 | $0 | Unlimited | 3 | 60 minutes | 10 |
| Plus (`pro`) | $3.99 | $39.00 | Unlimited | 8 | 75 minutes | 60 |
| Pro (`max`) | $7.99 | $79.00 | Unlimited | 20 | 170 minutes | 250 |

Annual prices are about ten monthly payments (two months free). Every allowance
resets Monday at 00:00 UTC. Unused allowance does not roll over.

Plus and Pro include the desktop calendar companion (Mac and Windows menu-bar /
tray robot: reminders, one-click recording, live captions). Pro adds semantic
search over meeting, note and calendar history and asking the companion about
past meetings; indexing runs on every plan, so upgrading makes existing history
searchable at once. Booking links are available on every plan, and booking-page
branding on every paid plan.

The Free plan should complete a real workflow before asking for payment. A
limit prompt appears only after the server denies the next unit of usage. The
prompt must show usage, allowance, reset date, the next appropriate plan, and a
way to continue without purchasing.

## What counts

- Notes are unlimited on every plan and are not counted against an allowance.
- A meeting counts when recording starts successfully. A failed start releases
  its reservation. Retrying the same idempotent request does not count twice.
- Transcription counts uploaded audio duration in whole billable minutes and is
  reserved before paid processing begins. Failed processing releases unused
  reservations when it is safe to retry.
- AI scheduling counts only a request that reaches an upstream model. Local
  parsing, ordinary calendar CRUD, previews, retries served from an idempotency
  record, and deterministic scheduling do not count.

Do not use client-side counters as authority. All clients display the same
server entitlement response and the same typed `USAGE_LIMIT_REACHED` result.

## Commerce by distribution channel

| Client | Purchase system | Rule |
| --- | --- | --- |
| Web | Stripe Checkout | Plus and Pro monthly/annual |
| Chrome extension | First-party pricing handoff to Stripe | Open a user-initiated `scholarcal.com` tab; never embed checkout or payment code |
| Direct Electron desktop download | Stripe Checkout | Same account and Stripe products as web |
| iPhone/iPad App Store build | StoreKit 2 | Offer the same four logical products as auto-renewable subscriptions |
| iPhone/iPad app offered on Apple-silicon Mac | StoreKit 2 | Same subscription group as iPhone/iPad |
| Future Mac App Store build | StoreKit 2 | Use the same subscription group when App Store Connect permits it |

Apple Pay is not a replacement for in-app purchase. A user who already bought
on another platform can sign in and use that entitlement. Before starting a new
purchase, show the current provider and direct the user to its management flow
so an account is not billed by both Stripe and Apple.

Team plans and cryptocurrency checkout are hidden for launch. Team billing
needs real organization ownership, seats, invitations, role enforcement, and
proration before it is sellable. Cryptocurrency checkout was not a recurring,
cross-platform subscription and must not grant entitlements.

## Funnel

The extension is a product-led acquisition channel:

1. Install free and sign in.
2. Complete calendar, notes, assistant, study, or recorder work in context.
3. See remaining weekly allowance in the feature where it matters.
4. At the limit, open the first-party pricing page with a whitelisted
   `source` and `feature` attribution.
5. Buy one ScholarCal subscription, then return to the same extension workflow.
6. After demonstrated value, offer the native app from a normal ScholarCal
   surface; do not interrupt the limit decision with a second call to action.

Allowed funnel sources are `pricing`, `extension`, `web`, `desktop`, and
`limit`. Allowed limit features are `notes_created`, `meetings_recorded`,
`meeting_transcription_minutes`, and `ai_scheduling`. Store both values in the
checkout and resulting subscription metadata.

## Unit-economics guardrail

The most important variable cost is transcription. The current
`gpt-4o-mini-transcribe` published estimate is $0.003 per minute. At four and
one-third weeks per month, fully using the transcription allowance (60 / 75 /
170 minutes a week, the stopgap caps from PRC-010) costs about $0.78 on Free,
$0.97 on Plus, and $2.21 on Pro. Paid plans also stream realtime captions to
ElevenLabs Scribe at about $0.22–0.39 per hour; at the caps that is up to about
$2.11 a month on Plus and $4.79 on Pro. When captions cover a recording, the
batch pass is skipped (PERF-014), so a fully captioned month costs the caption
figure instead of the batch figure, not both.

Illustrative monthly contribution of a monthly subscription at the published
caps (batch transcription only / fully captioned at $0.39 per hour):

| Channel | Plus after payment fee and capped transcription | Pro after payment fee and capped transcription |
| --- | ---: | ---: |
| Stripe US domestic card, including 0.7% Stripe Billing | about $2.57 / $1.43 | about $5.19 / $2.61 |
| App Store standard first-year 70% proceeds | about $1.82 / $0.68 | about $3.38 / $0.80 |
| App Store 85% proceeds | about $2.42 / $1.28 | about $4.58 / $2.00 |

With the stopgap caps a subscriber who uses the whole transcription allowance
no longer costs more than they pay. The previous caps (120 / 480 / 1,800) lost
about $2.69 (Plus) and $16.00 (Pro) a month on Stripe at full use. The caps are
a stopgap until the credits model (docs/spec/credits.md) replaces weekly
minutes; watch the percentile usage below before raising any cap.

These are not profit figures. They exclude taxes, refunds, storage, meeting
summaries, other model calls, hosting, customer support, and acquisition costs.
Measure actual cost per account and alert when projected variable cost exceeds
35% of net proceeds for Stripe or 45% for App Store purchases. Do not market an
allowance as unlimited.

Current pricing references:

- OpenAI API pricing: https://developers.openai.com/api/docs/pricing
- GPT-4o mini pricing: https://developers.openai.com/api/docs/models/gpt-4o-mini
- Stripe Payments pricing: https://stripe.com/pricing
- Stripe Billing pricing: https://stripe.com/billing/pricing
- Apple subscription proceeds: https://developer.apple.com/app-store/subscriptions/

## Metrics required before changing the catalog

Record these as server-side events without note contents, prompts, audio, or
payment-card data:

- weekly active account and active client surfaces;
- feature started, feature completed, and typed limit reached;
- units reserved, refunded, and consumed per feature;
- model, input/output tokens, audio minutes, storage bytes, and estimated cost;
- limit-to-pricing, pricing-to-checkout, and checkout-to-paid conversion by
  source, feature, tier, and billing interval;
- downgrade, voluntary cancellation, failed payment, grace period, refund, and
  30/60/90-day paid retention;
- accounts with concurrent active Stripe and App Store subscriptions.

Review the 50th, 80th, 90th, 95th, and 99th percentile usage separately for
Free, Plus, and Pro. Change a limit only if the data explains the expected effect
on activation, conversion, retention, and gross contribution. Keep a catalog
version on every usage and conversion event so historical cohorts remain
interpretable.

## Launch decisions

- No blanket 14-day paid trial. Recurring Free allowances are the trial.
- Prompt at 100% of an allowance; use quiet progress indicators around 70% and
  90%, without blocking or modal spam.
- Recommend Plus to Free accounts. Recommend Pro to Plus accounts that hit a
  limit. Do not show a purchase button to Pro accounts at a weekly cap.
- Preserve all user data on downgrade and keep read/export paths available.
- Give Chrome reviewers a synthetic, pre-provisioned Pro account (internal tier
  `max`) instead of asking them to purchase.
- Have counsel review public subscription, cancellation, refund, privacy, and
  account-deletion language before submission.
