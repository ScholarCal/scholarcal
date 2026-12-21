import { NextResponse } from 'next/server'
import { recommendedUpgrade, UPGRADE_REQUIRED } from '@/lib/billing/capabilities'
import type { MediaGateResult, MediaUsageSnapshot } from '@/lib/billing/mediaEntitlements'
import { billingTierDisplayName, PLAN_CATALOG, type PlanTier } from '@/lib/billing/planCatalog'
import { usageFeatureLabel } from '@/lib/billing/usageLimit'

/**
 * PRC-007: structured plan errors for the public API and MCP. The session
 * routes keep their 429 USAGE_LIMIT_REACHED shape for the web/mobile clients;
 * agents get one contract instead:
 *   402 QUOTA_EXCEEDED   — the plan includes the feature; this period's
 *                          allowance is spent (wait for reset_at or upgrade)
 *   403 UPGRADE_REQUIRED — the plan does not include the feature at all
 * Both carry tier + display name, limit/used/remaining, reset_at, the
 * recommended plan and an absolute upgrade_url.
 */
export const QUOTA_EXCEEDED = 'QUOTA_EXCEEDED' as const

export type PublicPlanLimitPayload = {
  error: string
  code: typeof QUOTA_EXCEEDED | typeof UPGRADE_REQUIRED
  feature: string
  period: 'week' | 'month' | 'day' | 'trial'
  tier: string
  tier_name: string
  limit: number | null
  used: number | null
  remaining: number
  reset_at: string | null
  recommended_plan: PlanTier | null
  recommended_plan_name: string | null
  upgrade_url: string | null
}

function upgradeLink(plan: PlanTier | null, origin: string, feature?: string): string | null {
  if (!plan) return null
  const url = new URL('/pricing', origin)
  url.searchParams.set('checkout', `${plan}_monthly`)
  url.searchParams.set('source', 'api')
  if (feature) url.searchParams.set('feature', feature)
  return url.toString()
}

function normalizeRecommended(value: unknown, tier: string): PlanTier | null {
  if (value === 'pro' || value === 'max') return value
  if (value === null) return null
  return recommendedUpgrade(tier)
}

/** Map the session routes' USAGE_LIMIT_REACHED body to the public contract. */
export function publicWeeklyLimitPayload(body: Record<string, unknown>, origin: string): PublicPlanLimitPayload {
  const tier = String(body.tier ?? 'free')
  const feature = String(body.feature ?? 'usage')
  const limit = typeof body.limit === 'number' ? body.limit : null
  const used = typeof body.used === 'number' ? body.used : null
  const remaining = typeof body.remaining === 'number' ? body.remaining : 0
  const resetAt = typeof body.reset_at === 'string' ? body.reset_at : null
  const recommended = normalizeRecommended(body.recommended_plan, tier)
  const tierName = billingTierDisplayName(tier)
  const label = usageFeatureLabel(feature)
  const notIncluded = limit === 0
  return {
    error: notIncluded
      ? `${label} are not included with ScholarCal ${tierName}.`
      : `Weekly ${label} allowance used (${used ?? limit} of ${limit} on ${tierName}). It resets ${resetAt ?? 'Monday 00:00 UTC'}${recommended ? `, or upgrade to ${PLAN_CATALOG[recommended].name} for more` : ''}.`,
    code: notIncluded ? UPGRADE_REQUIRED : QUOTA_EXCEEDED,
    feature,
    period: 'week',
    tier,
    tier_name: tierName,
    limit,
    used,
    remaining,
    reset_at: resetAt,
    recommended_plan: recommended,
    recommended_plan_name: recommended ? PLAN_CATALOG[recommended].name : null,
    upgrade_url: upgradeLink(recommended, origin),
  }
}

export function publicPlanLimitResponse(payload: PublicPlanLimitPayload): NextResponse {
  return NextResponse.json(payload, { status: payload.code === QUOTA_EXCEEDED ? 402 : 403 })
}

/**
 * If a delegated session-route response is a weekly quota denial, rewrite it
 * to the public contract; otherwise return it untouched.
 */
export async function toPublicQuotaResponse(response: Response, origin: string): Promise<Response> {
  if (response.status !== 429) return response
  let body: unknown
  try {
    body = await response.clone().json()
  } catch {
    return response
  }
  if (!body || typeof body !== 'object' || (body as { code?: unknown }).code !== 'USAGE_LIMIT_REACHED') return response
  return publicPlanLimitResponse(publicWeeklyLimitPayload(body as Record<string, unknown>, origin))
}

/** The public contract for a blocked YouTube media gate. */
export function publicMediaGatePayload(
  gate: Pick<MediaGateResult, 'decision' | 'reasonCode' | 'tier'>,
  snapshot: MediaUsageSnapshot | null,
  publicFeature: string,
  origin: string,
): PublicPlanLimitPayload {
  const tier = String(gate.tier ?? 'free')
  const tierName = billingTierDisplayName(tier)
  const recommended = recommendedUpgrade(tier)
  const upgradeRequired = gate.decision === 'upgrade_required'
  const daily = gate.reasonCode === 'DAILY_QUOTA_EXCEEDED'
  const limit = daily ? snapshot?.daily_limit ?? null : snapshot?.limit ?? null
  const used = daily ? snapshot?.daily_used ?? null : snapshot?.used ?? null
  const period: PublicPlanLimitPayload['period'] = upgradeRequired ? 'trial' : daily ? 'day' : 'month'
  const what = publicFeature === 'playlist_ingestions' ? 'Playlist ingestion' : 'YouTube summaries'
  return {
    error: upgradeRequired
      ? `${what} ${publicFeature === 'playlist_ingestions' ? 'is' : 'are'} included with ScholarCal ${PLAN_CATALOG.pro.name} and ${PLAN_CATALOG.max.name}. The free trial on ${tierName} has been used.`
      : `${what} allowance used for this ${period} on ${tierName}.${recommended ? ` Upgrade to ${PLAN_CATALOG[recommended].name} for more, or wait for the reset.` : ' It resets automatically.'}`,
    code: upgradeRequired ? UPGRADE_REQUIRED : QUOTA_EXCEEDED,
    feature: publicFeature,
    period,
    tier,
    tier_name: tierName,
    limit,
    used,
    remaining: 0,
    reset_at: upgradeRequired ? null : snapshot?.reset_at ?? null,
    recommended_plan: recommended,
    recommended_plan_name: recommended ? PLAN_CATALOG[recommended].name : null,
    upgrade_url: upgradeLink(recommended, origin),
  }
}
