import { createAdminClient } from '@/lib/supabase/admin'
import { ReferralService, type AttributionOutcome } from './ReferralService'
import { SupabaseReferralRepository } from './SupabaseReferralRepository'
import { REFERRAL_COOKIE } from './referralCookie'

type CookieJar = {
  get(name: string): { value: string } | undefined
  set(name: string, value: string, options?: Record<string, unknown>): void
}

/**
 * Credit a just-signed-in user to the friend whose link they followed, if any.
 *
 * Best-effort by contract: sign-in must never fail because of a referral. The
 * cookie is cleared whatever the outcome, so a bad code is not retried on every
 * later sign-in.
 */
export async function attributeReferralFromCookie(
  cookies: CookieJar,
  user: { id: string; created_at?: string | null } | null | undefined,
  service: () => ReferralService = () => new ReferralService(new SupabaseReferralRepository(createAdminClient())),
): Promise<AttributionOutcome | 'no_cookie' | 'failed'> {
  const code = cookies.get(REFERRAL_COOKIE)?.value
  if (!code || !user?.id) return 'no_cookie'

  try {
    cookies.set(REFERRAL_COOKIE, '', { path: '/', maxAge: 0 })
  } catch {
    // Read-only cookie store. The referral still gets a chance below.
  }

  try {
    return await service().attribute(code, { id: user.id, createdAt: user.created_at })
  } catch (error) {
    console.warn('[referrals.attribute.failed]', {
      userId: user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    return 'failed'
  }
}
