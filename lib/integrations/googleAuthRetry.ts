import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { ensureFreshToken, type GoogleConnection } from './google'

/** Retry only an explicitly rejected credential, never an ambiguous write failure. */
export async function withGoogleAuthRetry<T>(
  supabase: SupabaseClient<Database>,
  connection: GoogleConnection,
  operation: (fresh: GoogleConnection) => Promise<T>,
): Promise<T> {
  let fresh = await ensureFreshToken(supabase, connection)
  try {
    return await operation(fresh)
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'GOOGLE_AUTH_EXPIRED') throw error
    fresh = await ensureFreshToken(supabase, { ...fresh, tokenExpiresAt: null })
    return operation(fresh)
  }
}
