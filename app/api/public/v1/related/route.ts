import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { validateApiKeyFromHeader, requireScope } from '@/lib/auth/apiKey'
import { knowledgeSearchGate } from '@/lib/billing/knowledgeSearchGate'
import { createEmbeddingProvider } from '@/lib/knowledge/embeddings'
import { knowledgeRelatedQuerySchema } from '@/lib/knowledge/schema'
import { findRelated } from '@/lib/knowledge/search'

export const dynamic = 'force-dynamic'

// Agent-facing "what is this related to": for one of the owner's meetings,
// notes, events or emails, the nearest items from their other sources plus
// structural links (same meeting, same time) (API-013). Service-role client:
// findRelated filters by auth.userId, so another owner's source is a 404.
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
  const parsed = knowledgeRelatedQuerySchema.safeParse(Object.fromEntries(url.searchParams.entries()))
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
    const result = await findRelated({
      db: supabase as any,
      userId: auth.userId,
      embedder: createEmbeddingProvider(),
      sourceType: parsed.data.source_type,
      sourceId: parsed.data.source_id,
      types: parsed.data.types,
      limit: parsed.data.limit,
    })
    if (!result) {
      return NextResponse.json(
        { error: 'Source not found in your knowledge index', code: 'NOT_INDEXED' },
        { status: 404 },
      )
    }
    return NextResponse.json({
      success: true,
      anchor: result.anchor,
      count: result.related.length,
      related: result.related,
      index: result.index,
    })
  } catch (error) {
    console.error('[public/v1/related] lookup failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Could not load related items' }, { status: 500 })
  }
}
