import { NextResponse } from 'next/server'
import { z } from 'zod'
import { readCompanionDeck } from '@/lib/companion/flashcardDecks'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { canUseDesktopCompanion } from '@/lib/billing/capabilities'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { NotesServiceError } from '@/lib/notes/service'

export const dynamic = 'force-dynamic'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request, { params }: { params: Promise<{ deckId: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  if (!canUseDesktopCompanion(await resolveFreshBillingTier(auth.user.id))) {
    return NextResponse.json({ error: 'Desktop companion unavailable for this plan' }, { status: 403, headers })
  }

  const id = z.string().uuid().safeParse((await params).deckId)
  if (!id.success) return NextResponse.json({ error: 'Invalid deck id' }, { status: 400, headers })

  try {
    return NextResponse.json({ deck: await readCompanionDeck(auth.supabase, auth.user.id, id.data) }, { headers })
  } catch (error) {
    if (error instanceof NotesServiceError && error.code === 'NOTE_NOT_FOUND') {
      return NextResponse.json({ error: error.message }, { status: 404, headers })
    }
    return NextResponse.json({ error: 'Could not load flashcard deck' }, { status: 503, headers })
  }
}
