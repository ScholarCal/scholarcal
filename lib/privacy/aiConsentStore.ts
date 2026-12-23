import { createAdminClient } from '@/lib/supabase/admin'
import type { AiDataConsent } from './aiDisclosure'

/** Postgres and PostgREST codes for "this database has no such column yet". */
const MISSING_COLUMN_CODES = new Set(['42703', 'PGRST204'])

/**
 * The owner's recorded AI choice, or null when they were never asked.
 *
 * Reads on the admin client so background work and API-key callers get the same
 * answer as a signed-in request. A database without the column has never asked
 * anyone. Any other failure throws: "unknown" must not be read as permission.
 */
export async function readAiDataConsent(userId: string): Promise<AiDataConsent | null> {
  const { data, error } = await (createAdminClient() as any)
    .from('user_settings')
    .select('ai_data_consent')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    if (MISSING_COLUMN_CODES.has(error.code)) return null
    throw new Error(`AI permission lookup failed: ${error.message}`)
  }
  const value = data?.ai_data_consent
  return value === 'granted' || value === 'declined' ? value : null
}
