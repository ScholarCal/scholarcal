/**
 * GET /api/referrals/me
 *   The signed-in user's "Join me on ScholarCal" link, created on first call.
 *   200 { code, url, joined_count }
 */

import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { createAdminClient } from '@/lib/supabase/admin'
import { ReferralService } from '@/lib/referrals/ReferralService'
import { SupabaseReferralRepository } from '@/lib/referrals/SupabaseReferralRepository'
import { referralUrl } from '@/lib/referrals/referralCookie'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const service = new ReferralService(new SupabaseReferralRepository(createAdminClient()))
    const code = await service.getOrCreateCode(auth.user.id)
    const joinedCount = await service.joinedCount(auth.user.id).catch(() => 0)
    const origin = process.env.NEXT_PUBLIC_APP_URL?.trim() || new URL(request.url).origin
    return NextResponse.json({ code, url: referralUrl(origin, code), joined_count: joinedCount })
  } catch (error) {
    console.error('[referrals.me.failed]', {
      userId: auth.user.id,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json(
      { error: 'Could not load your invite link right now. Try again in a moment.' },
      { status: 500 },
    )
  }
}
