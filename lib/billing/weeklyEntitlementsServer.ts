import { createAdminClient } from '@/lib/supabase/admin'
import { refundWeeklyFeatureUsage } from '@/lib/billing/weeklyEntitlements'

/**
 * Refunds are intentionally service-role-only. Never accept a database client
 * from a browser request here: an end user must not be able to erase usage
 * after successful work.
 */
export async function safelyRefundWeeklyFeatureUsage(
  userId: string,
  reservationId: string | null | undefined,
  reason: string,
): Promise<void> {
  if (!reservationId) return
  try {
    await refundWeeklyFeatureUsage(createAdminClient(), userId, reservationId, reason)
  } catch (error) {
    console.error('[weekly-usage.refund.error]', {
      userId,
      reservationId,
      reason,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
