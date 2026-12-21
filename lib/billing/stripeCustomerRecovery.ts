import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import type { StripeBillingEnvironment } from './stripeEntitlements'

export async function replaceMissingStripeCustomer(input: {
  stripe: Stripe
  db: SupabaseClient<Database>
  userId: string
  email?: string | null
  staleCustomerId: string
  environment: StripeBillingEnvironment
}): Promise<{
  customerId: string
  subscriptions: Stripe.ApiList<Stripe.Subscription>
}> {
  const replacement = await input.stripe.customers.create({
    email: input.email ?? undefined,
    metadata: { userId: input.userId, replacesCustomerId: input.staleCustomerId },
  }, { idempotencyKey: `scholarcal-customer-recovery:${input.environment}:${input.userId}` })

  const { error } = await (input.db as any)
    .from('stripe_customers')
    .update({
      customer_id: replacement.id,
      deleted_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', input.userId)
    .eq('customer_id', input.staleCustomerId)

  if (error) {
    await input.stripe.customers.del(replacement.id).catch(() => {})
    throw new Error(`Could not repair the Stripe customer mapping: ${error.message}`)
  }

  const subscriptions = await input.stripe.subscriptions.list({
    customer: replacement.id,
    status: 'all',
    limit: 100,
  })
  return { customerId: replacement.id, subscriptions }
}
