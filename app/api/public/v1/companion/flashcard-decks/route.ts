import { NextResponse } from 'next/server'
import { authenticateAgentKey } from '@/lib/publicApi/agentAuth'
import { requireUnmeteredAgentWrite } from '@/lib/credits/agentWritePolicy'
import { CreditError } from '@/lib/credits/live'
import { saveCompanionDeck, sendFlashcardsSchema } from '@/lib/companion/flashcardDecks'
import { NotesServiceError } from '@/lib/notes/service'
import { weeklyUsageLimitFromError, weeklyUsageLimitPayload } from '@/lib/billing/weeklyEntitlements'

export const dynamic = 'force-dynamic'

export async function POST(request: Request) {
  const auth = await authenticateAgentKey(request, 'agent:write')
  if (!auth.ok) return auth.response

  const body = sendFlashcardsSchema.safeParse(await request.json().catch(() => null))
  if (!body.success) {
    return NextResponse.json({ error: 'Validation failed', details: body.error.flatten() }, { status: 400 })
  }

  const { db, userId, keyId } = auth.principal
  try {
    await requireUnmeteredAgentWrite(userId, keyId)
    const result = await saveCompanionDeck(db, userId, body.data)
    return NextResponse.json({ ...result, open_requested: body.data.open_on_companion === true },
      { status: result.created ? 201 : 200 })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    if (error instanceof NotesServiceError && error.code === 'NOTE_VERSION_CONFLICT') {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 409 })
    }
    const limit = weeklyUsageLimitFromError(error)
    if (limit) return NextResponse.json(weeklyUsageLimitPayload(limit), { status: 429 })
    return NextResponse.json({ error: 'Could not save flashcard deck' }, { status: 500 })
  }
}
