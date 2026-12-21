import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'

function displayName(user: { email?: string | null; user_metadata?: Record<string, unknown> } | null): string | null {
  if (!user) return null
  const metadata = user.user_metadata ?? {}
  const candidates = [metadata.full_name, metadata.name, metadata.display_name]
  const named = candidates.find((value) => typeof value === 'string' && value.trim().length > 0)
  if (typeof named === 'string') return named.trim()
  return user.email?.split('@')[0] || null
}

/** Returns only the referrer's display name; referral links expose no account identifiers. */
export const getPublicReferrerName = cache(async (code: string): Promise<string | null> => {
  const db = createAdminClient()
  const { data: referral, error } = await (db as any).from('referral_codes')
    .select('user_id')
    .eq('code', code)
    .maybeSingle()
  if (error || !referral?.user_id) return null
  const { data } = await db.auth.admin.getUserById(referral.user_id)
  return displayName(data.user as any)
})
