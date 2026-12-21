import { NextResponse } from 'next/server'
import { z } from 'zod'
import { listCompanionDecks } from '@/lib/companion/flashcardDecks'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { canUseDesktopCompanion } from '@/lib/billing/capabilities'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  if (!canUseDesktopCompanion(await resolveFreshBillingTier(auth.user.id))) {
    return NextResponse.json({ error: 'Desktop companion unavailable for this plan' }, { status: 403, headers })
  }

  const after = z.string().uuid().optional().safeParse(new URL(request.url).searchParams.get('after') ?? undefined)
  if (!after.success) return NextResponse.json({ error: 'Invalid deck cursor' }, { status: 400, headers })

  try {
    return NextResponse.json(await listCompanionDecks(auth.supabase, auth.user.id, after.data), { headers })
  } catch {
    return NextResponse.json({ error: 'Could not list flashcard decks' }, { status: 503, headers })
  }
}
