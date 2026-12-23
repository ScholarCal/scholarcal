import { NextResponse } from 'next/server'
import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { canUseKnowledgeSearch, upgradeRequiredPayload } from '@/lib/billing/capabilities'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'

/**
 * PRC-004: knowledge retrieval is a Pro (internal 'max') capability. Resolves
 * the authoritative tier like the other paid gates and fails closed when the
 * billing lookup fails. Returns null when the caller may search, otherwise the
 * response to send. Indexing is never plan-gated — only these read paths.
 *
 * SEC-018 is checked first: every one of these paths sends the question or the
 * event to an AI company, so an owner who turned AI off gets that answer rather
 * than an offer to upgrade.
 */
export async function knowledgeSearchGate(userId: string, request: Request): Promise<NextResponse | null> {
  const aiDenied = await aiPermissionGate(userId)
  if (aiDenied) return aiDenied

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
