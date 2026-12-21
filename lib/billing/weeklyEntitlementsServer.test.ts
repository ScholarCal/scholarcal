import { describe, expect, it, vi } from 'vitest'

const mockRpc = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}))

import { safelyRefundWeeklyFeatureUsage } from './weeklyEntitlementsServer'

describe('service-only weekly usage refunds', () => {
  it('identifies the authenticated owner through the service-role RPC', async () => {
    mockRpc.mockResolvedValue({
      data: { released: true, reservationId: 'reservation-1', feature: 'ai_scheduling', used: 0 },
      error: null,
    })

    await safelyRefundWeeklyFeatureUsage('user-1', 'reservation-1', 'upstream_failed')

    expect(mockRpc).toHaveBeenCalledWith('refund_weekly_feature_usage_for_user', {
      p_user_id: 'user-1',
      p_reservation_id: 'reservation-1',
      p_reason: 'upstream_failed',
    })
  })
})
