import { NextResponse } from 'next/server'
import { canUseKnowledgeSearch, upgradeRequiredPayload } from '@/lib/billing/capabilities'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

/**
 * PRC-004: knowledge retrieval is a Pro (internal 'max') capability. Resolves
 * the authoritative tier like the other paid gates and fails closed when the
 * billing lookup fails. Returns null when the caller may search, otherwise the
 * response to send. Indexing is never gated — only these read paths.
 */
export async function knowledgeSearchGate(userId: string, request: Request): Promise<NextResponse | null> {
  let tier: string
  try {
    tier = await resolveFreshBillingTier(userId)
  } catch (error) {
    console.error('[knowledge-search.gate] billing lookup failed', error instanceof Error ? error.message : error)
    return NextResponse.json(
      { error: 'Could not confirm your plan. Try again shortly.', code: 'BILLING_LOOKUP_FAILED' },
      { status: 503 },
    )
  }
  if (canUseKnowledgeSearch(tier)) return null
  return NextResponse.json(
    upgradeRequiredPayload('knowledgeSearch', tier, new URL(request.url).origin),
    { status: 403 },
  )
}
