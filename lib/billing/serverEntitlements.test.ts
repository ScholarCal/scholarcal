import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc }),
}))

import { resolveFreshBillingTier } from './serverEntitlements'

describe('resolveFreshBillingTier', () => {
  beforeEach(() => rpc.mockReset())

  it('reads the authoritative effective tier through the service client', async () => {
    rpc.mockResolvedValue({ data: 'pro', error: null })

    await expect(resolveFreshBillingTier('user-1')).resolves.toBe('pro')
    expect(rpc).toHaveBeenCalledWith('effective_billing_tier', { p_user_id: 'user-1' })
  })

  it('fails closed on RPC errors or invalid tier values', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } })
    await expect(resolveFreshBillingTier('user-1')).rejects.toThrow('BILLING_LOOKUP_FAILED:offline')

    rpc.mockResolvedValueOnce({ data: 'enterprise', error: null })
    await expect(resolveFreshBillingTier('user-1')).rejects.toThrow('invalid effective tier')
  })
})
