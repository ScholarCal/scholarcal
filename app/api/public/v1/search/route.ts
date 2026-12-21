import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { knowledgeSearchGate } from '@/lib/billing/knowledgeSearchGate'
import { createEmbeddingProvider } from '@/lib/knowledge/embeddings'
import { knowledgeSearchQuerySchema } from '@/lib/knowledge/schema'
import { searchKnowledge } from '@/lib/knowledge/search'

export const dynamic = 'force-dynamic'

// Agent-facing semantic + keyword search over the key owner's meetings
// (summaries and transcripts), notes, calendar events and stored email
// (API-012). Service-role client: searchKnowledge filters by auth.userId.
export async function GET(request: Request) {
  const supabase = createAdminClient()

  const auth = await validateApiKeyFromHeader(
    supabase,
    request.headers.get('authorization') ?? '',
  )
  if (!auth) {
    return NextResponse.json({ error: 'Invalid, expired, or revoked API key' }, { status: 401 })
  }
  if (!requireScope(auth.scopes, 'agent:read')) {
    return NextResponse.json({ error: 'Insufficient scopes: agent:read required' }, { status: 403 })
  }

  const url = new URL(request.url)
  const parsed = knowledgeSearchQuerySchema.safeParse(Object.fromEntries(url.searchParams.entries()))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  // PRC-004: retrieval is a Pro capability; indexing still runs on every plan.
  const denied = await knowledgeSearchGate(auth.userId, request)
  if (denied) return denied

  try {
    const result = await searchKnowledge({
      db: supabase as any,
      userId: auth.userId,
      embedder: createEmbeddingProvider(),
      params: {
        query: parsed.data.q,
        types: parsed.data.types,
        since: parsed.data.since ?? null,
        until: parsed.data.until ?? null,
        limit: parsed.data.limit,
      },
    })
    return NextResponse.json({
      success: true,
      query: parsed.data.q,
      mode: result.mode,
      count: result.results.length,
      results: result.results,
      index: result.index,
    })
  } catch (error) {
    console.error('[public/v1/search] search failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Could not search your knowledge index' }, { status: 500 })
  }
}
