/**
 * Service-role client for Claw protocol routes. External agents authenticate
 * with AIT + PoP, not Supabase sessions, so RLS cannot scope their queries —
 * every query in these code paths MUST filter by the authenticated DID /
 * resolved user id explicitly.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export function getClawServiceDb(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceRoleKey) {
    throw new Error('Supabase service credentials are not configured')
  }
  return createClient(url, serviceRoleKey)
}
