import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { handleKnowledgeAsk, parseAskBody } from '@/lib/knowledge/askEndpoint'

export const dynamic = 'force-dynamic'

// Search, index catch-up and up to two model calls: the default 10s is not enough.
export const maxDuration = 60

// Desktop companion: "What did Golden say I should do?" answered from the
// signed-in owner's meetings with [M#] citations (API-014). Session (cookie or
// Supabase bearer) auth only: API keys use /api/public/v1/ask.
export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })

  const parsed = await parseAskBody(request)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  return handleKnowledgeAsk(
    { userId: auth.user.id, reserveDb: auth.supabase, client: 'companion', request },
    { question: parsed.data.question, since: parsed.data.since ?? null, until: parsed.data.until ?? null },
  )
}
