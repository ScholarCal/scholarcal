import type Stripe from 'stripe'
import type { BillingTier } from './gates'

export type StripePlan = {
  planKey: string
  tier: Exclude<BillingTier, 'free' | 'dev'>
}

export type ResolvedStripeSubscription = StripePlan & {
  subscriptionId: string
  customerId: string
  priceId: string
  status: Stripe.Subscription.Status
  currentPeriodStart: number | null
  currentPeriodEnd: number | null
  cancelAtPeriodEnd: boolean
  paymentMethodBrand: string | null
  paymentMethodLast4: string | null
  livemode: boolean
}

export type StripeBillingEnvironment = 'production' | 'sandbox'

export function assertStripeRuntimeEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): StripeBillingEnvironment {
  const key = env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY not configured')
  const actual = key.startsWith('sk_live_')
    ? 'production'
    : key.startsWith('sk_test_')
      ? 'sandbox'
      : null
  if (!actual) throw new Error('STRIPE_SECRET_KEY has an unrecognized mode')

  const configured = env.STRIPE_BILLING_ENVIRONMENT
  if (configured !== undefined && configured !== 'production' && configured !== 'sandbox') {
    throw new Error('STRIPE_BILLING_ENVIRONMENT must be production or sandbox')
  }
  if (env.NODE_ENV === 'production' && !configured && actual !== 'production') {
    throw new Error('Production checkout requires a live Stripe key')
  }
  if (configured && configured !== actual) {
    throw new Error(`Stripe key mode (${actual}) does not match STRIPE_BILLING_ENVIRONMENT (${configured})`)
  }
  return actual
}

const TIER_RANK: Record<ResolvedStripeSubscription['tier'], number> = {
  pro: 1,
  team_pro: 2,
  max: 3,
  team_max: 4,
}

const STATUS_RANK: Partial<Record<Stripe.Subscription.Status, number>> = {
  active: 5,
  trialing: 4,
  past_due: 3,
  paused: 2,
  incomplete: 1,
}

export function stripePriceCatalog(env: NodeJS.ProcessEnv = process.env): Map<string, StripePlan> {
  const entries: Array<[string | undefined, StripePlan]> = [
    [env.STRIPE_PRICE_PRO_MONTHLY, { planKey: 'pro_monthly', tier: 'pro' }],
    [env.STRIPE_PRICE_PRO_ANNUAL, { planKey: 'pro_annual', tier: 'pro' }],
    [env.STRIPE_PRICE_MAX_MONTHLY, { planKey: 'max_monthly', tier: 'max' }],
    [env.STRIPE_PRICE_MAX_ANNUAL, { planKey: 'max_annual', tier: 'max' }],
    [env.STRIPE_PRICE_TEAM_PRO_MONTHLY, { planKey: 'team_pro_monthly', tier: 'team_pro' }],
    [env.STRIPE_PRICE_TEAM_PRO_ANNUAL, { planKey: 'team_pro_annual', tier: 'team_pro' }],
    [env.STRIPE_PRICE_TEAM_MAX_MONTHLY, { planKey: 'team_max_monthly', tier: 'team_max' }],
    [env.STRIPE_PRICE_TEAM_MAX_ANNUAL, { planKey: 'team_max_annual', tier: 'team_max' }],
  ]
  return new Map(entries.filter((entry): entry is [string, StripePlan] => Boolean(entry[0])))
}

function periodValue(subscription: Stripe.Subscription, field: 'current_period_start' | 'current_period_end'): number | null {
  const rootValue = (subscription as unknown as Record<string, unknown>)[field]
  if (typeof rootValue === 'number') return rootValue
  const itemValue = (subscription.items.data[0] as unknown as Record<string, unknown> | undefined)?.[field]
  return typeof itemValue === 'number' ? itemValue : null
}

export function resolveStripeSubscriptions(
  subscriptions: Stripe.Subscription[],
  catalog: Map<string, StripePlan>,
): ResolvedStripeSubscription[] {
  return subscriptions.flatMap((subscription) => {
    const item = subscription.items.data.find((candidate) => catalog.has(candidate.price.id))
    if (!item) return []
    const plan = catalog.get(item.price.id)!
    const paymentMethod = typeof subscription.default_payment_method === 'object'
      ? subscription.default_payment_method
      : null

    return [{
      ...plan,
      subscriptionId: subscription.id,
      customerId: typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id,
      priceId: item.price.id,
      status: subscription.status,
      currentPeriodStart: periodValue(subscription, 'current_period_start'),
      currentPeriodEnd: periodValue(subscription, 'current_period_end'),
      cancelAtPeriodEnd: subscription.cancel_at_period_end,
      paymentMethodBrand: paymentMethod && 'card' in paymentMethod ? paymentMethod.card?.brand ?? null : null,
      paymentMethodLast4: paymentMethod && 'card' in paymentMethod ? paymentMethod.card?.last4 ?? null : null,
      livemode: subscription.livemode,
    }]
  })
}

export function pickPrimaryStripeSubscription(
  subscriptions: ResolvedStripeSubscription[],
): ResolvedStripeSubscription | null {
  return [...subscriptions].sort((left, right) => {
    const status = (STATUS_RANK[right.status] ?? 0) - (STATUS_RANK[left.status] ?? 0)
    if (status !== 0) return status
    const tier = TIER_RANK[right.tier] - TIER_RANK[left.tier]
    if (tier !== 0) return tier
    return (right.currentPeriodEnd ?? 0) - (left.currentPeriodEnd ?? 0)
  })[0] ?? null
}

export function stripeSubscriptionGrantsAccess(status: Stripe.Subscription.Status): boolean {
  return status === 'active' || status === 'trialing'
}

export function unixSecondsToIso(value: number | null): string | null {
  return value === null ? null : new Date(value * 1000).toISOString()
}
