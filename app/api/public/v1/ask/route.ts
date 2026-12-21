import { NextResponse } from 'next/server'
import { requireScope, validateApiKeyFromHeader } from '@/lib/auth/apiKey'
import { handleKnowledgeAsk, parseAskBody } from '@/lib/knowledge/askEndpoint'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

// Search, index catch-up and up to two model calls: the default 10s is not enough.
export const maxDuration = 60

// Agent-facing conversational answer over the key owner's meetings with
// [M#] citations and meeting disambiguation (API-014). Read-only on data;
// uses one weekly AI call, refunded when no answer is produced.
export async function POST(request: Request) {
  const supabase = createAdminClient()
  const auth = await validateApiKeyFromHeader(supabase, request.headers.get('authorization') ?? '')
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }

  const parsed = await parseAskBody(request)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  return handleKnowledgeAsk(
    { userId: auth.userId, keyId: auth.keyId, reserveDb: supabase, trustedUserId: auth.userId, client: 'public_api', request },
    { question: parsed.data.question, since: parsed.data.since ?? null, until: parsed.data.until ?? null },
  )
}
