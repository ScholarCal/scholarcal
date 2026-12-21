import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient as createServiceClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { checkoutReturnOrigins, validateCheckoutReturnUrl } from '@/lib/billing/checkoutUrls'
import { claimBillingPurchase, settleBillingPurchaseClaim } from '@/lib/billing/purchaseClaims'
import { assertStripeRuntimeEnvironment } from '@/lib/billing/stripeEntitlements'
import { isMissingStripeCustomer } from '@/lib/billing/cancelStripeBilling'
import { replaceMissingStripeCustomer } from '@/lib/billing/stripeCustomerRecovery'
import {
  EARLY_SUPPORTER_CAMPAIGN_KEY,
  EARLY_SUPPORTER_PLAN_KEY,
  earlySupporterTrialEnd,
  offerTokenHash,
} from '@/lib/campaigns/earlySupporter'

export const dynamic = 'force-dynamic'

const PRICE_MAP = {
  pro_monthly: process.env.STRIPE_PRICE_PRO_MONTHLY,
  pro_annual: process.env.STRIPE_PRICE_PRO_ANNUAL,
  max_monthly: process.env.STRIPE_PRICE_MAX_MONTHLY,
  max_annual: process.env.STRIPE_PRICE_MAX_ANNUAL,
} as const

const checkoutSchema = z.object({
  plan_key: z.enum(['pro_monthly', 'pro_annual', 'max_monthly', 'max_annual']),
  mode: z.literal('subscription').optional(),
  quantity: z.literal(1).optional(),
  source: z.enum(['pricing', 'extension', 'web', 'desktop', 'limit', 'campaign']).optional(),
  feature: z.enum([
    'notes_created',
    'meetings_recorded',
    'meeting_transcription_minutes',
    'ai_scheduling',
  ]).optional(),
  success_url: z.string().url(),
  cancel_url: z.string().url(),
  offer_token: z.string().min(32).max(128).optional(),
}).strict()

const ENTITLED_STRIPE_STATUSES = new Set<Stripe.Subscription.Status>([
  'active',
  'trialing',
  'past_due',
])

function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY not configured')
  const environment = assertStripeRuntimeEnvironment()
  return { client: new Stripe(key), environment }
}

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase service role not configured')
  return createServiceClient(url, key)
}

export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { user } = auth

    const parsedBody = checkoutSchema.safeParse(await request.json().catch(() => null))
    if (!parsedBody.success) {
      return NextResponse.json({
        error: 'Invalid checkout request',
        code: 'CHECKOUT_INVALID',
        details: parsedBody.error.flatten(),
      }, { status: 400 })
    }
    const {
      plan_key,
      success_url,
      cancel_url,
      source = 'pricing',
      feature,
      offer_token: offerToken,
    } = parsedBody.data

    const priceId = PRICE_MAP[plan_key]
    if (!priceId) {
      return NextResponse.json({ error: 'This plan is not configured', code: 'CHECKOUT_PLAN_UNAVAILABLE' }, { status: 503 })
    }

    const requestOrigin = new URL(request.url).origin
    const configuredOrigin = process.env.NEXT_PUBLIC_APP_URL
    // In production, never trust a request Host header as a Checkout redirect
    // authority. Development may use the current localhost origin.
    const allowedOrigins = checkoutReturnOrigins({
      production: process.env.NODE_ENV === 'production',
      configuredOrigin,
      requestOrigin,
    })
    if (allowedOrigins.length === 0) {
      return NextResponse.json({
        error: 'Checkout is not configured',
        code: 'CHECKOUT_ORIGIN_UNAVAILABLE',
      }, { status: 503 })
    }
    const safeSuccessUrl = validateCheckoutReturnUrl({ rawUrl: success_url, kind: 'success', allowedOrigins })
    const safeCancelUrl = validateCheckoutReturnUrl({
      rawUrl: cancel_url,
      kind: 'cancel',
      allowedOrigins,
      additionalPathnames: source === 'campaign' ? ['/offer/early-supporter'] : [],
    })
    if (!safeSuccessUrl || !safeCancelUrl) {
      return NextResponse.json({ error: 'Invalid checkout return URL', code: 'CHECKOUT_RETURN_URL_INVALID' }, { status: 400 })
    }
    if (source === 'campaign') {
      const cancelToken = new URL(safeCancelUrl).searchParams.get('token')
      if (!offerToken || cancelToken !== offerToken) {
        return NextResponse.json({ error: 'Invalid checkout return URL', code: 'CHECKOUT_RETURN_URL_INVALID' }, { status: 400 })
      }
    }

    const serviceSupabase = getServiceSupabase()
    let campaignOffer: { id: string; campaign_key: string; trial_months: number } | null = null
    let trialEnd: Date | null = null
    if (offerToken) {
      if (source !== 'campaign' || plan_key !== EARLY_SUPPORTER_PLAN_KEY) {
        return NextResponse.json({ error: 'This offer is not available for that plan.', code: 'OFFER_INVALID' }, { status: 400 })
      }
      const { data, error } = await (serviceSupabase as any)
        .from('campaign_offers')
        .select('id,campaign_key,trial_months,expires_at,redeemed_at')
        .eq('token_hash', offerTokenHash(offerToken))
        .eq('user_id', user.id)
        .maybeSingle()
      if (error) return NextResponse.json({ error: 'The offer is temporarily unavailable.', code: 'OFFER_UNAVAILABLE' }, { status: 503 })
      if (!data || data.campaign_key !== EARLY_SUPPORTER_CAMPAIGN_KEY || data.redeemed_at || new Date(data.expires_at).getTime() <= Date.now()) {
        return NextResponse.json({ error: 'This offer is no longer available for this account.', code: 'OFFER_UNAVAILABLE' }, { status: 404 })
      }
      campaignOffer = data
      trialEnd = earlySupporterTrialEnd(new Date())
    } else if (source === 'campaign') {
      return NextResponse.json({ error: 'A campaign offer link is required.', code: 'OFFER_REQUIRED' }, { status: 400 })
    }
    const { data: providerSubscriptions, error: providerLookupError } = await serviceSupabase
      .from('billing_provider_subscriptions')
      .select('provider,status,current_period_end,grace_period_end,environment')
      .eq('user_id', user.id)
      .eq('environment', 'production')
    if (providerLookupError) {
      console.error('[billing/checkout] provider entitlement lookup failed:', providerLookupError)
      return NextResponse.json({ error: 'Could not verify the current subscription', code: 'CHECKOUT_ENTITLEMENT_UNAVAILABLE' }, { status: 503 })
    }

    const now = Date.now()
    const existingEntitlement = providerSubscriptions?.find((subscription) => {
      if (!['active', 'trialing', 'grace_period'].includes(subscription.status)) return false
      const end = subscription.grace_period_end ?? subscription.current_period_end
      return end == null || new Date(end).getTime() > now
    })
    if (existingEntitlement) {
      return NextResponse.json({
        error: `This account already has an active ${existingEntitlement.provider === 'app_store' ? 'App Store' : 'ScholarCal'} subscription. Manage that subscription instead of purchasing twice.`,
        code: 'SUBSCRIPTION_ALREADY_ACTIVE',
        provider: existingEntitlement.provider,
      }, { status: 409 })
    }

    const { client: stripe, environment: stripeEnvironment } = getStripe()

    // Find or create Stripe customer
    // Note: do NOT filter deleted_at here because user_id/customer_id are unique.
    // A soft-deleted row still blocks inserts and would otherwise cause false 500s.
    const { data: existing } = await serviceSupabase
      .from('stripe_customers')
      .select('customer_id, deleted_at')
      .eq('user_id', user.id)
      .maybeSingle()

    let customerId: string

    if (existing?.customer_id) {
      customerId = existing.customer_id
      if (existing.deleted_at) {
        await serviceSupabase
          .from('stripe_customers')
          .update({ deleted_at: null, updated_at: new Date().toISOString() })
          .eq('user_id', user.id)
      }
    } else {
      const newCustomer = await stripe.customers.create({
        email: user.email,
        metadata: { userId: user.id },
      }, { idempotencyKey: `scholarcal-customer:${stripeEnvironment}:${user.id}` })
      console.log(`[billing/checkout] created Stripe customer ${newCustomer.id} for ${user.id}`)

      const { error: insertError } = await serviceSupabase
        .from('stripe_customers')
        .insert({ user_id: user.id, customer_id: newCustomer.id })

      if (insertError) {
        console.error('[billing/checkout] failed saving stripe_customers row:', insertError)

        // Handle race/unique conflicts by reusing existing mapping.
        const { data: recovered } = await serviceSupabase
          .from('stripe_customers')
          .select('customer_id')
          .eq('user_id', user.id)
          .maybeSingle()

        if (recovered?.customer_id) {
          customerId = recovered.customer_id
        } else {
          // Cleanup orphaned Stripe customer only when recovery failed.
          await stripe.customers.del(newCustomer.id).catch(() => {})
          return NextResponse.json({ error: 'Failed to save customer' }, { status: 500 })
        }
      } else {
        customerId = newCustomer.id
      }
    }

    let remoteSubscriptions: Stripe.ApiList<Stripe.Subscription>
    try {
      remoteSubscriptions = await stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 100,
      })
    } catch (error) {
      if (!isMissingStripeCustomer(error)) throw error

      // Customer IDs belong to one Stripe mode. Accounts created while the
      // app used sandbox Stripe keep a locally valid ID that does not exist
      // after production switches to the live key. Replace that stale mapping
      // once, then continue the same checkout attempt.
      const staleCustomerId = customerId
      const recovered = await replaceMissingStripeCustomer({
        stripe,
        db: serviceSupabase,
        userId: user.id,
        email: user.email,
        staleCustomerId,
        environment: stripeEnvironment,
      })
      customerId = recovered.customerId
      remoteSubscriptions = recovered.subscriptions
      console.warn('[billing/checkout] replaced missing Stripe customer', {
        userId: user.id,
        staleCustomerId,
        customerId,
        stripeEnvironment,
      })
    }
    if (remoteSubscriptions.data.some((subscription) => ENTITLED_STRIPE_STATUSES.has(subscription.status))) {
      return NextResponse.json({
        error: 'This account already has a Stripe subscription. Manage it from Billing settings.',
        code: 'SUBSCRIPTION_ALREADY_ACTIVE',
      }, { status: 409 })
    }

    const { data: sub } = await serviceSupabase
      .from('stripe_subscriptions')
      .select('id')
      .eq('customer_id', customerId)
      .maybeSingle()

    if (!sub) {
      await serviceSupabase
        .from('stripe_subscriptions')
        .insert({ customer_id: customerId, status: 'not_started' })
    }

    const attribution = {
      funnel_source: source,
      ...(feature ? { limit_feature: feature } : {}),
    }
    const claimToken = crypto.randomUUID()
    const purchaseClaim = await claimBillingPurchase({
      db: serviceSupabase,
      userId: user.id,
      provider: 'stripe',
      planKey: plan_key,
      claimToken,
    })
    if (purchaseClaim.outcome === 'subscription_conflict') {
      return NextResponse.json({
        error: 'This account already has a subscription. Manage it from Billing settings.',
        code: 'SUBSCRIPTION_ALREADY_ACTIVE',
        provider: purchaseClaim.provider,
      }, { status: 409 })
    }
    if (purchaseClaim.outcome === 'existing' && purchaseClaim.checkoutSessionUrl) {
      return NextResponse.json({
        sessionId: purchaseClaim.checkoutSessionId,
        url: purchaseClaim.checkoutSessionUrl,
        reused: true,
      })
    }
    if (!['claimed', 'resume'].includes(purchaseClaim.outcome) || !purchaseClaim.claimId || !purchaseClaim.claimToken) {
      return NextResponse.json({
        error: 'Another purchase is already in progress.',
        code: 'PURCHASE_ALREADY_IN_PROGRESS',
        retry_after_seconds: purchaseClaim.retryAfterSeconds,
      }, { status: 409 })
    }

    const checkoutRequestFingerprint = createHash('sha256').update(JSON.stringify({
      customerId,
      priceId,
      successUrl: safeSuccessUrl,
      cancelUrl: safeCancelUrl,
      source,
      feature: feature ?? null,
      campaignOfferId: campaignOffer?.id ?? null,
      trialEnd: trialEnd?.toISOString() ?? null,
    })).digest('hex')
    const { data: requestBound, error: requestBindError } = await serviceSupabase.rpc(
      'bind_stripe_purchase_claim_request',
      {
        p_user_id: user.id,
        p_claim_id: purchaseClaim.claimId,
        p_claim_token: purchaseClaim.claimToken,
        p_fingerprint: checkoutRequestFingerprint,
      },
    )
    if (requestBindError) {
      return NextResponse.json({ error: 'Could not bind this Checkout attempt', code: 'CHECKOUT_CLAIM_UNAVAILABLE' }, { status: 503 })
    }
    if (requestBound !== true) {
      return NextResponse.json({
        error: 'Retry the original Checkout request until it completes or expires.',
        code: 'CHECKOUT_RETRY_MISMATCH',
      }, { status: 409 })
    }

    const leaseEndMs = new Date(purchaseClaim.leaseExpiresAt ?? '').getTime()
    if (!Number.isFinite(leaseEndMs)) {
      throw new Error('Purchase claim has an invalid lease')
    }
    // Stable across retries and exactly three minutes inside the Stripe claim.
    const checkoutExpiresAt = Math.floor(leaseEndMs / 1000) - (3 * 60)

    let session: Stripe.Checkout.Session | null = null
    try {
      const purchaseMetadata = {
        user_id: user.id,
        plan_key,
        purchase_claim_token: purchaseClaim.claimToken,
        ...attribution,
        ...(campaignOffer ? { campaign_offer_id: campaignOffer.id, campaign_key: campaignOffer.campaign_key } : {}),
      }
      session = await stripe.checkout.sessions.create({
        customer: customerId,
        payment_method_types: ['card'],
        line_items: [{ price: priceId, quantity: 1 }],
        mode: 'subscription',
        client_reference_id: user.id,
        metadata: purchaseMetadata,
        subscription_data: {
          metadata: purchaseMetadata,
          ...(trialEnd ? { trial_end: Math.floor(trialEnd.getTime() / 1000) } : {}),
        },
        allow_promotion_codes: true,
        // Stripe requires at least 30 minutes from its own receive time. Leave
        // clock/transit margin while staying inside the 35-minute DB lease.
        expires_at: checkoutExpiresAt,
        success_url: safeSuccessUrl,
        cancel_url: safeCancelUrl,
      }, {
        // Claim rows are reused, so the random token—not the row id—is the
        // unique Stripe operation boundary for this purchase attempt.
        idempotencyKey: `scholarcal-checkout:${purchaseClaim.claimToken}`,
      })

      const { data: attached, error: attachError } = await serviceSupabase.rpc(
        'attach_stripe_checkout_to_purchase_claim',
        {
          p_user_id: user.id,
          p_claim_id: purchaseClaim.claimId,
          p_claim_token: purchaseClaim.claimToken,
          p_session_id: session.id,
          p_session_url: session.url,
        },
      )
      if (attachError || attached !== true) {
        throw new Error(attachError?.message ?? 'Could not persist Checkout ownership')
      }
      if (campaignOffer) {
        const { error: offerUpdateError } = await (serviceSupabase as any)
          .from('campaign_offers')
          .update({ checkout_session_id: session.id, updated_at: new Date().toISOString() })
          .eq('id', campaignOffer.id)
          .is('redeemed_at', null)
        if (offerUpdateError) throw new Error('Could not reserve the campaign offer')
      }
    } catch (error) {
      // If session creation timed out, Stripe may have committed the session
      // even though no response arrived. Retain the lease so the next request
      // recovers with the same claim-token idempotency key. If a session is
      // known, release only after Stripe confirms it is no longer payable.
      let confirmedExpired = false
      if (session?.id) {
        const expired = await stripe.checkout.sessions.expire(session.id).catch(() => null)
        confirmedExpired = expired?.status === 'expired'
      }
      if (confirmedExpired) {
        await settleBillingPurchaseClaim({
          db: serviceSupabase,
          userId: user.id,
          claimToken: purchaseClaim.claimToken,
          status: 'released',
          reason: 'stripe_checkout_creation_failed_after_confirmed_expiration',
        }).catch(() => {})
      }
      throw error
    }

    console.info('[billing/checkout] session created', { sessionId: session.id, userId: user.id, planKey: plan_key })

    return NextResponse.json({
      sessionId: session.id,
      url: session.url,
      purchaseClaimToken: purchaseClaim.claimToken,
    })
  } catch (err) {
    console.error('[billing/checkout] error:', err)
    return NextResponse.json({
      error: 'Checkout could not be started. Please try again.',
      code: 'CHECKOUT_FAILED',
    }, { status: 500 })
  }
}
