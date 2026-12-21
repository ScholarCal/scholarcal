export type PurchaseProvider = 'stripe' | 'app_store'
export type PurchasePlanKey = 'pro_monthly' | 'pro_annual' | 'max_monthly' | 'max_annual'

export type PurchaseClaimDecision = {
  outcome: 'claimed' | 'resume' | 'existing' | 'busy' | 'subscription_conflict'
  claimId: string | null
  claimToken: string | null
  provider: string | null
  leaseExpiresAt: string | null
  retryAfterSeconds: number | null
  checkoutSessionId: string | null
  checkoutSessionUrl: string | null
}

function normalizeDecision(data: unknown): PurchaseClaimDecision {
  if (!data || typeof data !== 'object') throw new Error('BILLING_PURCHASE_CLAIM_INVALID_RESPONSE')
  const row = data as Record<string, unknown>
  const outcome = String(row.outcome ?? '')
  if (!['claimed', 'resume', 'existing', 'busy', 'subscription_conflict'].includes(outcome)) {
    throw new Error('BILLING_PURCHASE_CLAIM_INVALID_RESPONSE')
  }
  return {
    outcome: outcome as PurchaseClaimDecision['outcome'],
    claimId: row.claimId == null ? null : String(row.claimId),
    claimToken: row.claimToken == null ? null : String(row.claimToken),
    provider: row.provider == null ? null : String(row.provider),
    leaseExpiresAt: row.leaseExpiresAt == null ? null : String(row.leaseExpiresAt),
    retryAfterSeconds: Number.isFinite(Number(row.retryAfterSeconds)) ? Number(row.retryAfterSeconds) : null,
    checkoutSessionId: row.checkoutSessionId == null ? null : String(row.checkoutSessionId),
    checkoutSessionUrl: row.checkoutSessionUrl == null ? null : String(row.checkoutSessionUrl),
  }
}

export async function claimBillingPurchase({
  db,
  userId,
  provider,
  planKey,
  claimToken = crypto.randomUUID(),
}: {
  db: any
  userId: string
  provider: PurchaseProvider
  planKey: PurchasePlanKey
  claimToken?: string
}): Promise<PurchaseClaimDecision> {
  const { data, error } = await db.rpc('claim_billing_purchase_for_user', {
    p_user_id: userId,
    p_provider: provider,
    p_plan_key: planKey,
    p_claim_token: claimToken,
  })
  if (error) throw new Error(`BILLING_PURCHASE_CLAIM_FAILED:${error.message ?? 'unknown error'}`)
  const decision = normalizeDecision(data)
  return decision.outcome === 'claimed' ? { ...decision, claimToken } : decision
}

export async function settleBillingPurchaseClaim({
  db,
  userId,
  claimToken,
  status,
  reason,
}: {
  db: any
  userId: string
  claimToken: string
  status: 'completed' | 'released'
  reason?: string
}): Promise<boolean> {
  const { data, error } = await db.rpc('settle_billing_purchase_claim_for_user', {
    p_user_id: userId,
    p_claim_token: claimToken,
    p_status: status,
    p_reason: reason ?? null,
  })
  if (error) throw new Error(`BILLING_PURCHASE_SETTLEMENT_FAILED:${error.message ?? 'unknown error'}`)
  return data === true
}
