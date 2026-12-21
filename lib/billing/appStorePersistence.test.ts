import { describe, expect, it, vi } from 'vitest'
import type { VerifiedAppStoreEntitlement } from './appStoreEntitlements'
import { persistAppStoreEntitlements, persistClaimedAppStorePurchase } from './appStorePersistence'

const USER_ID = '2f1df4a2-1669-4e34-92c2-587df648ef18'

function entitlement(overrides: Partial<VerifiedAppStoreEntitlement> = {}): VerifiedAppStoreEntitlement {
  return {
    userId: USER_ID,
    environment: 'production',
    originalTransactionId: '100000000001',
    transactionId: '100000000002',
    productId: 'com.scholarcal.pro.monthly',
    productKey: 'pro_monthly',
    billingTier: 'pro',
    status: 'active',
    currentPeriodStart: '2026-07-01T00:00:00.000Z',
    currentPeriodEnd: '2026-08-01T00:00:00.000Z',
    gracePeriodEnd: null,
    cancelAtPeriodEnd: false,
    sourceSignedAt: '2026-07-01T00:00:01.000Z',
    metadata: { product_id: 'com.scholarcal.pro.monthly' },
    ...overrides,
  }
}

function billingDb() {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.order = vi.fn(async () => ({ data: [], error: null }))

  const rpc = vi.fn(async (name: string, _args?: Record<string, unknown>) => ({
    data: name === 'refresh_effective_billing_tier' ? 'pro' : true,
    error: null,
  }))

  return {
    db: { rpc, from: vi.fn(() => query) },
    rpc,
  }
}

describe('persistAppStoreEntitlements', () => {
  it('upserts an account-bound verified transaction before refreshing the mirror', async () => {
    const { db, rpc } = billingDb()
    const verified = entitlement()

    await persistAppStoreEntitlements(db as any, [verified], {
      userId: USER_ID,
      mode: 'purchase',
    })

    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'upsert_app_store_provider_subscription',
      'complete_matching_app_store_purchase_claim',
      'refresh_effective_billing_tier',
    ])
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({
      p_user_id: USER_ID,
      p_environment: 'production',
      p_original_transaction_id: verified.originalTransactionId,
      p_current_period_end: verified.currentPeriodEnd,
    })
  })

  it('commits a claimed purchase through one atomic RPC', async () => {
    const { db, rpc } = billingDb()
    const verified = entitlement()

    await persistClaimedAppStorePurchase(db as any, [verified], {
      userId: USER_ID,
      purchaseClaimToken: '11111111-1111-4111-8111-111111111111',
    })

    expect(rpc.mock.calls.map(([name]) => name)).toEqual([
      'complete_app_store_purchase_claim',
    ])
    expect(rpc).toHaveBeenCalledWith('complete_app_store_purchase_claim', {
      p_user_id: USER_ID,
      p_claim_token: '11111111-1111-4111-8111-111111111111',
      p_entitlements: [verified],
    })
  })

  it.each(['restore', 'refresh'] as const)(
    'never expires subscriptions from an absent %s device snapshot',
    async (mode) => {
      const { db, rpc } = billingDb()

      // Include the retired property to cover requests from an older native
      // build. Persistence must ignore it rather than treating it as authority.
      await persistAppStoreEntitlements(db as any, [], {
        userId: USER_ID,
        mode,
        environmentHint: 'production',
      } as any)

      expect(rpc.mock.calls.map(([name]) => name)).toEqual([
        'refresh_effective_billing_tier',
      ])
      expect(rpc).not.toHaveBeenCalledWith(
        'expire_absent_app_store_subscriptions',
        expect.anything(),
      )
    },
  )

  it('rejects a verified entitlement bound to another account', async () => {
    const { db, rpc } = billingDb()

    await expect(persistAppStoreEntitlements(db as any, [entitlement({
      userId: '32f3fab8-6d93-4480-96dc-fd00f0b2b278',
    })], {
      userId: USER_ID,
      mode: 'restore',
    })).rejects.toThrow(/another user/)
    expect(rpc).not.toHaveBeenCalled()
  })
})
