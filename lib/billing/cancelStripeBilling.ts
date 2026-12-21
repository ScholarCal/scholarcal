import Stripe from 'stripe'

type BillingDatabase = {
  from: (table: string) => any
}

type StripeCustomerClient = {
  customers: {
    del: (customerId: string) => Promise<unknown>
  }
}

export type StripeBillingCancellationResult = {
  customerId: string | null
  canceled: boolean
  alreadyMissing: boolean
}

function createStripeClient(): StripeCustomerClient {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY is not configured')
  return new Stripe(key)
}

export function isMissingStripeCustomer(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === 'object'
    && 'code' in error
    && (error as { code?: unknown }).code === 'resource_missing',
  )
}

/**
 * Permanently remove the user's Stripe Customer before deleting local data.
 * Stripe customer deletion immediately cancels every active subscription and
 * removes saved payment methods, including subscriptions missing from a stale
 * local stripe_subscriptions row.
 *
 * This operation is intentionally fail-closed: any lookup or Stripe error
 * other than an already-missing customer aborts account deletion.
 */
export async function cancelStripeBillingForAccount(
  db: BillingDatabase,
  userId: string,
  stripeClient?: StripeCustomerClient,
): Promise<StripeBillingCancellationResult> {
  const { data: customer, error } = await db
    .from('stripe_customers')
    .select('customer_id')
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw new Error(`Failed to look up Stripe customer: ${error.message}`)
  if (!customer?.customer_id) {
    return { customerId: null, canceled: false, alreadyMissing: false }
  }

  const customerId = String(customer.customer_id)
  try {
    await (stripeClient ?? createStripeClient()).customers.del(customerId)
    return { customerId, canceled: true, alreadyMissing: false }
  } catch (error) {
    // A missing remote Customer cannot have an active subscription attached,
    // so retries remain safe after a prior successful Stripe deletion.
    if (isMissingStripeCustomer(error)) {
      return { customerId, canceled: false, alreadyMissing: true }
    }
    throw error
  }
}
