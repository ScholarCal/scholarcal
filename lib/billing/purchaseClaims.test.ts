import { describe, expect, it, vi } from 'vitest'
import { claimBillingPurchase, settleBillingPurchaseClaim } from './purchaseClaims'

describe('billing purchase claims', () => {
  it('claims a purchase atomically and keeps the supplied operation token', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        outcome: 'claimed',
        claimId: 'claim-1',
        leaseExpiresAt: '2099-01-01T00:00:00Z',
      },
      error: null,
    })

    await expect(claimBillingPurchase({
      db: { rpc },
      userId: 'user-1',
      provider: 'stripe',
      planKey: 'pro_monthly',
      claimToken: '11111111-1111-4111-8111-111111111111',
    })).resolves.toMatchObject({
      outcome: 'claimed',
      claimId: 'claim-1',
      claimToken: '11111111-1111-4111-8111-111111111111',
    })

    expect(rpc).toHaveBeenCalledWith('claim_billing_purchase_for_user', {
      p_user_id: 'user-1',
      p_provider: 'stripe',
      p_plan_key: 'pro_monthly',
      p_claim_token: '11111111-1111-4111-8111-111111111111',
    })
  })

  it('surfaces invalid responses and settles only through the server RPC', async () => {
    const invalidRpc = vi.fn().mockResolvedValue({ data: { outcome: 'unknown' }, error: null })
    await expect(claimBillingPurchase({
      db: { rpc: invalidRpc }, userId: 'user-1', provider: 'app_store', planKey: 'max_annual',
    })).rejects.toThrow('BILLING_PURCHASE_CLAIM_INVALID_RESPONSE')

    const rpc = vi.fn().mockResolvedValue({ data: true, error: null })
    await expect(settleBillingPurchaseClaim({
      db: { rpc },
      userId: 'user-1',
      claimToken: 'token-1',
      status: 'completed',
    })).resolves.toBe(true)
    expect(rpc).toHaveBeenCalledWith('settle_billing_purchase_claim_for_user', {
      p_user_id: 'user-1',
      p_claim_token: 'token-1',
      p_status: 'completed',
      p_reason: null,
    })
  })
})
