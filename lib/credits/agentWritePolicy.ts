import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { CreditError, creditsLive } from './live'

/** Policy-only gate for writes with no credit tariff. Pass the authenticated key's owner and id. */
export async function requireUnmeteredAgentWrite(userId: string, keyId?: string) {
  if (!creditsLive(userId)) return
  if (!keyId) throw new CreditError('AGENT_WRITE_FORBIDDEN')

  const { data, error } = await (createAdminClient() as unknown as SupabaseClient)
    .from('credit_agent_policies')
    .select('allow_writes,api_keys!inner(user_id,revoked_at,expires_at)')
    .eq('key_id', keyId)
    .eq('api_keys.user_id', userId)
    .is('api_keys.revoked_at', null)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`, { referencedTable: 'api_keys' })
    .maybeSingle()
  if (error) throw new CreditError('CREDIT_UNAVAILABLE')
  if (!data?.allow_writes) throw new CreditError('AGENT_WRITE_FORBIDDEN')
}
