import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  pickPrimaryStripeSubscription,
  resolveStripeSubscriptions,
  assertStripeRuntimeEnvironment,
  stripePriceCatalog,
  unixSecondsToIso,
} from '@/lib/billing/stripeEntitlements'
import { existingWebhookClaimState } from '@/lib/billing/webhookClaims'
import { settleBillingPurchaseClaim } from '@/lib/billing/purchaseClaims'

export const dynamic = 'force-dynamic'

const SYNC_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.expired',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.payment_failed',
  'invoice.payment_succeeded',
])

function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY not configured')
  assertStripeRuntimeEnvironment()
  return new Stripe(key)
}

function customerIdFromEvent(event: Stripe.Event): string | null {
  const object = event.data.object as unknown as Record<string, unknown>
  const customer = object.customer
  if (typeof customer === 'string') return customer
  if (customer && typeof customer === 'object' && 'id' in customer && typeof customer.id === 'string') return customer.id
  return null
}

type WebhookClaimResult = 'claimed' | 'processed' | 'busy'

async function claimWebhookEvent(db: any, event: Stripe.Event): Promise<WebhookClaimResult> {
  const now = new Date().toISOString()
  const { error } = await db.from('billing_webhook_events').insert({
    provider: 'stripe',
    event_id: event.id,
    event_type: event.type,
    status: 'processing',
    updated_at: now,
  })
  if (!error) return 'claimed'
  if (error.code !== '23505') throw new Error(`Could not claim Stripe event: ${error.message}`)

  const { data: existing, error: readError } = await db
    .from('billing_webhook_events')
    .select('id,status,updated_at')
    .eq('provider', 'stripe')
    .eq('event_id', event.id)
    .maybeSingle()
  if (readError || !existing) throw new Error(readError?.message ?? 'Could not read Stripe event claim')
  const existingState = existingWebhookClaimState(existing)
  if (existingState === 'processed') return 'processed'
  if (existingState === 'busy') return 'busy'

  const { error: retryError } = await db
    .from('billing_webhook_events')
    .update({ status: 'processing', error: null, updated_at: now })
    .eq('id', existing.id)
  if (retryError) throw new Error(`Could not retry Stripe event: ${retryError.message}`)
  return 'claimed'
}

async function finishWebhookEvent(db: any, eventId: string, error?: unknown) {
  const failed = error !== undefined
  const message = failed
    ? (error instanceof Error ? error.message : String(error)).slice(0, 2_000)
    : null
  await db.from('billing_webhook_events').update({
    status: failed ? 'failed' : 'processed',
    error: message,
    processed_at: failed ? null : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('provider', 'stripe').eq('event_id', eventId)
}

export async function syncStripeCustomer(stripe: Stripe, db: any, customerId: string) {
  const { data: customer, error: customerError } = await db
    .from('stripe_customers')
    .select('user_id')
    .eq('customer_id', customerId)
    .is('deleted_at', null)
    .maybeSingle()
  if (customerError) throw new Error(`Stripe customer lookup failed: ${customerError.message}`)
  if (!customer?.user_id) return

  const remote = await stripe.subscriptions.list({
    customer: customerId,
    limit: 100,
    status: 'all',
    expand: ['data.default_payment_method'],
  })
  const resolved = resolveStripeSubscriptions(remote.data, stripePriceCatalog())
  const primary = pickPrimaryStripeSubscription(resolved)
  const recognizedIds = new Set(resolved.map((subscription) => subscription.subscriptionId))

  const { data: previousRows } = await db
    .from('billing_provider_subscriptions')
    .select('id,external_subscription_id')
    .eq('user_id', customer.user_id)
    .eq('provider', 'stripe')

  for (const previous of previousRows ?? []) {
    if (recognizedIds.has(previous.external_subscription_id)) continue
    await db.from('billing_provider_subscriptions').update({
      status: 'unrecognized',
      updated_at: new Date().toISOString(),
    }).eq('id', previous.id)
  }

  for (const subscription of resolved) {
    const { error: providerError } = await db.from('billing_provider_subscriptions').upsert({
      user_id: customer.user_id,
      provider: 'stripe',
      environment: subscription.livemode ? 'production' : 'sandbox',
      external_customer_id: customerId,
      external_subscription_id: subscription.subscriptionId,
      product_key: subscription.planKey,
      billing_tier: subscription.tier,
      status: subscription.status,
      current_period_start: unixSecondsToIso(subscription.currentPeriodStart),
      current_period_end: unixSecondsToIso(subscription.currentPeriodEnd),
      grace_period_end: null,
      cancel_at_period_end: subscription.cancelAtPeriodEnd,
      metadata: {},
      updated_at: new Date().toISOString(),
    }, { onConflict: 'provider,environment,external_subscription_id' })
    if (providerError) throw new Error(`Could not store Stripe entitlement: ${providerError.message}`)
  }

  const localSubscription = primary
    ? {
        customer_id: customerId,
        subscription_id: primary.subscriptionId,
        price_id: primary.priceId,
        current_period_start: primary.currentPeriodStart,
        current_period_end: primary.currentPeriodEnd,
        cancel_at_period_end: primary.cancelAtPeriodEnd,
        payment_method_brand: primary.paymentMethodBrand,
        payment_method_last4: primary.paymentMethodLast4,
        status: primary.status,
        deleted_at: null,
        updated_at: new Date().toISOString(),
      }
    : {
        customer_id: customerId,
        subscription_id: null,
        price_id: null,
        current_period_start: null,
        current_period_end: null,
        cancel_at_period_end: false,
        payment_method_brand: null,
        payment_method_last4: null,
        status: 'not_started',
        deleted_at: null,
        updated_at: new Date().toISOString(),
      }

  const { error: subscriptionError } = await db
    .from('stripe_subscriptions')
    .upsert(localSubscription, { onConflict: 'customer_id' })
  if (subscriptionError) throw new Error(`Could not store Stripe subscription: ${subscriptionError.message}`)

  const { error: settingsError } = await db.from('user_settings').upsert({
    user_id: customer.user_id,
    stripe_price_id: primary?.priceId ?? null,
    stripe_subscription_id: primary?.subscriptionId ?? null,
    billing_cycle: primary?.planKey.endsWith('_annual') ? 'annual' : 'monthly',
  }, { onConflict: 'user_id' })
  if (settingsError) throw new Error(`Could not update Stripe billing reference: ${settingsError.message}`)

  const { error: refreshError } = await db.rpc('refresh_effective_billing_tier', {
    p_user_id: customer.user_id,
  })
  if (refreshError) throw new Error(`Could not refresh effective entitlement: ${refreshError.message}`)
}

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'Webhook not configured' }, { status: 503 })

  const signature = request.headers.get('stripe-signature')
  if (!signature) return NextResponse.json({ error: 'Missing Stripe signature' }, { status: 400 })

  const stripe = getStripe()
  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, secret)
  } catch (error) {
    console.warn('[billing/webhook] signature rejected', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Invalid Stripe signature' }, { status: 400 })
  }

  const db = createAdminClient() as any
  let claimed = false
  try {
    const claim = await claimWebhookEvent(db, event)
    if (claim === 'processed') return NextResponse.json({ received: true, duplicate: true })
    if (claim === 'busy') {
      // A 2xx here could make Stripe stop retrying after the original worker
      // crashes. Ask it to retry until this event is durably processed.
      return NextResponse.json({ error: 'Webhook event is already processing' }, { status: 503 })
    }
    claimed = true

    if (SYNC_EVENTS.has(event.type)) {
      const customerId = customerIdFromEvent(event)
      if (customerId) await syncStripeCustomer(stripe, db, customerId)
    }

    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.expired') {
      const session = event.data.object as Stripe.Checkout.Session
      const userId = session.metadata?.user_id
      const claimToken = session.metadata?.purchase_claim_token
      if (userId && claimToken) {
        await settleBillingPurchaseClaim({
          db,
          userId,
          claimToken,
          status: event.type === 'checkout.session.completed' ? 'completed' : 'released',
          reason: event.type === 'checkout.session.expired' ? 'checkout_session_expired' : undefined,
        })
      }
      const campaignOfferId = session.metadata?.campaign_offer_id
      if (event.type === 'checkout.session.completed' && userId && campaignOfferId) {
        const { error: offerError } = await db
          .from('campaign_offers')
          .update({ redeemed_at: new Date().toISOString(), checkout_session_id: session.id, updated_at: new Date().toISOString() })
          .eq('id', campaignOfferId)
          .eq('user_id', userId)
          .is('redeemed_at', null)
        if (offerError) throw new Error(`Could not redeem campaign offer: ${offerError.message}`)
      }
    }

    await finishWebhookEvent(db, event.id)
    return NextResponse.json({ received: true })
  } catch (error) {
    if (claimed) await finishWebhookEvent(db, event.id, error)
    console.error('[billing/webhook] processing failed', {
      eventId: event.id,
      eventType: event.type,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Webhook processing failed' }, { status: 500 })
  }
}
