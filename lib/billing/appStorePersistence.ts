import type { VerifiedAppStoreEntitlement } from './appStoreEntitlements'

type BillingDatabase = {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>
  from(table: string): any
}

export type AppStoreSyncMode = 'purchase' | 'restore' | 'refresh' | 'notification'

async function readAppStoreSubscriptions(db: BillingDatabase, userId: string, tier: unknown) {
  const { data: subscriptions, error: readError } = await db
    .from('billing_provider_subscriptions')
    .select('environment,product_key,billing_tier,status,current_period_end,grace_period_end,cancel_at_period_end')
    .eq('user_id', userId)
    .eq('provider', 'app_store')
    .order('current_period_end', { ascending: false })
  if (readError) throw new Error(`Could not read App Store entitlements: ${readError.message}`)

  return { tier: typeof tier === 'string' ? tier : 'free', subscriptions: subscriptions ?? [] }
}

export async function persistClaimedAppStorePurchase(
  db: BillingDatabase,
  entitlements: VerifiedAppStoreEntitlement[],
  options: { userId: string; purchaseClaimToken: string },
) {
  if (entitlements.length !== 1 || entitlements[0].userId !== options.userId.toLowerCase()) {
    throw new Error('Refusing to persist a mismatched claimed App Store purchase')
  }
  const { data: tier, error } = await db.rpc('complete_app_store_purchase_claim', {
    p_user_id: options.userId,
    p_claim_token: options.purchaseClaimToken,
    p_entitlements: entitlements,
  })
  if (error) throw new Error(`Could not complete App Store purchase: ${error.message}`)
  return readAppStoreSubscriptions(db, options.userId, tier)
}

export async function persistAppStoreEntitlements(
  db: BillingDatabase,
  entitlements: VerifiedAppStoreEntitlement[],
  options: {
    userId: string
    mode: AppStoreSyncMode
  },
) {
  for (const entitlement of entitlements) {
    if (entitlement.userId !== options.userId.toLowerCase()) {
      throw new Error('Refusing to persist an App Store entitlement for another user')
    }
    const { error } = await db.rpc('upsert_app_store_provider_subscription', {
      p_user_id: options.userId,
      p_environment: entitlement.environment,
      p_original_transaction_id: entitlement.originalTransactionId,
      p_transaction_id: entitlement.transactionId,
      p_product_key: entitlement.productKey,
      p_billing_tier: entitlement.billingTier,
      p_status: entitlement.status,
      p_current_period_start: entitlement.currentPeriodStart,
      p_current_period_end: entitlement.currentPeriodEnd,
      p_grace_period_end: entitlement.gracePeriodEnd,
      p_cancel_at_period_end: entitlement.cancelAtPeriodEnd,
      p_source_signed_at: entitlement.sourceSignedAt,
      p_metadata: entitlement.metadata,
    })
    if (error) throw new Error(`Could not store App Store entitlement: ${error.message}`)
  }

  // Restore and refresh payloads are device snapshots, not authoritative lists
  // of every subscription Apple knows about. They may safely add or update a
  // verified transaction, but absence is reconciled only by Apple server data.

  // A StoreKit pending purchase can complete through transactionUpdate after
  // the original sheet has returned. The verified account+product transaction
  // safely closes its retained cross-provider claim.
  for (const entitlement of entitlements) {
    const { error } = await db.rpc('complete_matching_app_store_purchase_claim', {
      p_user_id: options.userId,
      p_plan_key: entitlement.productKey,
      p_source_signed_at: entitlement.sourceSignedAt,
    })
    if (error) throw new Error(`Could not reconcile pending App Store purchase: ${error.message}`)
  }

  const { data: tier, error: refreshError } = await db.rpc('refresh_effective_billing_tier', {
    p_user_id: options.userId,
  })
  if (refreshError) throw new Error(`Could not refresh effective entitlement: ${refreshError.message}`)

  return readAppStoreSubscriptions(db, options.userId, tier)
}
