import type { BillingTier } from '@/lib/billing/gates'
import { createAdminClient } from '@/lib/supabase/admin'

const VALID_BILLING_TIERS = new Set<BillingTier>([
  'free',
  'pro',
  'max',
  'team_pro',
  'team_max',
  'dev',
])

/**
 * Resolve the authoritative, production-only tier through the service-role RPC.
 * Callers must fail closed when this throws; user_settings is only a UI mirror.
 */
export async function resolveFreshBillingTier(userId: string): Promise<BillingTier> {
  const db = createAdminClient() as any
  const { data, error } = await db.rpc('effective_billing_tier', { p_user_id: userId })

  if (error) {
    throw new Error(`BILLING_LOOKUP_FAILED:${error.message}`)
  }
  if (typeof data !== 'string' || !VALID_BILLING_TIERS.has(data as BillingTier)) {
    throw new Error('BILLING_LOOKUP_FAILED:invalid effective tier')
  }

  return data as BillingTier
}
