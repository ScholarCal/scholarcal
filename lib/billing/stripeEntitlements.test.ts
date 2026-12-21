import { describe, expect, it } from 'vitest'
import type Stripe from 'stripe'
import {
  assertStripeRuntimeEnvironment,
  pickPrimaryStripeSubscription,
  resolveStripeSubscriptions,
  stripePriceCatalog,
  stripeSubscriptionGrantsAccess,
} from './stripeEntitlements'

function subscription({
  id,
  price,
  status,
  periodEnd,
}: {
  id: string
  price: string
  status: Stripe.Subscription.Status
  periodEnd: number
}): Stripe.Subscription {
  return {
    id,
    customer: 'cus_1',
    status,
    cancel_at_period_end: false,
    default_payment_method: null,
    items: { data: [{ price: { id: price }, current_period_end: periodEnd }] },
  } as unknown as Stripe.Subscription
}

describe('Stripe entitlement resolution', () => {
  const catalog = stripePriceCatalog({
    STRIPE_PRICE_PRO_MONTHLY: 'price_pro',
    STRIPE_PRICE_MAX_MONTHLY: 'price_max',
  } as unknown as NodeJS.ProcessEnv)

  it('ignores unknown prices and resolves configured plans', () => {
    const resolved = resolveStripeSubscriptions([
      subscription({ id: 'sub_unknown', price: 'price_unknown', status: 'active', periodEnd: 10 }),
      subscription({ id: 'sub_pro', price: 'price_pro', status: 'active', periodEnd: 20 }),
    ], catalog)

    expect(resolved).toHaveLength(1)
    expect(resolved[0]).toMatchObject({ subscriptionId: 'sub_pro', planKey: 'pro_monthly', tier: 'pro' })
  })

  it('prefers an active entitlement over a higher but canceled tier', () => {
    const primary = pickPrimaryStripeSubscription(resolveStripeSubscriptions([
      subscription({ id: 'sub_max', price: 'price_max', status: 'canceled', periodEnd: 30 }),
      subscription({ id: 'sub_pro', price: 'price_pro', status: 'active', periodEnd: 20 }),
    ], catalog))

    expect(primary?.subscriptionId).toBe('sub_pro')
  })

  it('does not grant paid access for past-due or canceled subscriptions', () => {
    expect(stripeSubscriptionGrantsAccess('active')).toBe(true)
    expect(stripeSubscriptionGrantsAccess('trialing')).toBe(true)
    expect(stripeSubscriptionGrantsAccess('past_due')).toBe(false)
    expect(stripeSubscriptionGrantsAccess('canceled')).toBe(false)
  })

  it('rejects key/environment mismatches and never permits a test key in production', () => {
    expect(assertStripeRuntimeEnvironment({
      NODE_ENV: 'test',
      STRIPE_SECRET_KEY: 'sk_test_example',
      STRIPE_BILLING_ENVIRONMENT: 'sandbox',
    } as NodeJS.ProcessEnv)).toBe('sandbox')

    expect(assertStripeRuntimeEnvironment({
      NODE_ENV: 'production',
      STRIPE_SECRET_KEY: 'sk_live_example',
    } as NodeJS.ProcessEnv)).toBe('production')

    expect(() => assertStripeRuntimeEnvironment({
      NODE_ENV: 'production',
      STRIPE_SECRET_KEY: 'sk_test_example',
    } as NodeJS.ProcessEnv)).toThrow('requires a live Stripe key')

    expect(() => assertStripeRuntimeEnvironment({
      NODE_ENV: 'production',
      STRIPE_SECRET_KEY: 'sk_test_example',
      STRIPE_BILLING_ENVIRONMENT: 'production',
    } as NodeJS.ProcessEnv)).toThrow('does not match')
  })
})
