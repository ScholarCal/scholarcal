import { canUseKnowledgeSearch, recommendedUpgrade, tierHasCapability } from '@/lib/billing/capabilities'
import { mediaUsageSnapshot, type MediaUsageSnapshot } from '@/lib/billing/mediaEntitlements'
import {
  billingTierDisplayName,
  PLAN_CATALOG,
  PLAN_TIERS,
  publicPlanTierForBillingTier,
  type BillingTier,
  type PlanTier,
} from '@/lib/billing/planCatalog'
import { resolveFreshBillingTier } from '@/lib/billing/serverEntitlements'
import { publicWeeklyUsageFeature, type WeeklyUsageFeature } from '@/lib/billing/weeklyEntitlements'

/**
 * PRC-006: what an agent needs to plan around the owner's plan — the tier
 * (display name + internal key), every allowance with used/remaining and the
 * reset time. Limits are read from the same tables the quota RPCs enforce
 * (feature_policy, feature_weekly_usage, feature_usage_ledger), never from
 * marketing copy, so the report cannot promise more than the API allows.
 *
 * API-key routes run on the service-role client, so every read here carries
 * an explicit user_id filter (API-011).
 */

const WEEKLY_FEATURES: WeeklyUsageFeature[] = [
  'meetings_recorded',
  'meetings_transcription',
  'ai_scheduling',
  'notes_created',
]

const LABELS: Record<string, string> = {
  recorded_meetings: 'Recorded meetings',
  meeting_transcription_minutes: 'Transcription minutes',
  ai_scheduling: 'AI scheduling requests',
  notes_created: 'New notes',
  youtube_summaries: 'YouTube summaries',
  playlist_ingestions: 'Playlist ingestions',
}

export type UsageAllowance = {
  feature: string
  label: string
  period: 'week' | 'month' | 'trial' | 'unlimited'
  limit: number | null
  used: number
  remaining: number | null
  unlimited: boolean
  reset_at: string | null
  daily_limit?: number | null
  daily_used?: number | null
}

export type UsageReport = {
  success: true
  tier: { key: BillingTier; name: string; plan: PlanTier | null }
  week: { start: string; reset_at: string; resets: 'Monday 00:00 UTC' }
  allowances: UsageAllowance[]
  capabilities: { knowledge_search: boolean; booking_branding: boolean }
  upgrade: { recommended_plan: PlanTier; recommended_plan_name: string; upgrade_url: string } | null
  plans: Array<{
    key: PlanTier
    name: string
    monthly_price_usd: number
    annual_price_usd: number
    weekly: Record<string, number | null>
    knowledge_search: boolean
    booking_branding: boolean
  }>
}

/** Monday 00:00 UTC of the week containing `now` (Postgres date_trunc('week')). */
export function weeklyWindow(now = new Date()): { start: string; resetAt: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const daysSinceMonday = (start.getUTCDay() + 6) % 7
  start.setUTCDate(start.getUTCDate() - daysSinceMonday)
  const reset = new Date(start)
  reset.setUTCDate(reset.getUTCDate() + 7)
  return { start: start.toISOString(), resetAt: reset.toISOString() }
}

export { recommendedUpgrade }

function mediaAllowance(feature: string, snapshot: MediaUsageSnapshot): UsageAllowance {
  return {
    feature,
    label: LABELS[feature],
    period: snapshot.period,
    limit: snapshot.limit,
    used: snapshot.used,
    remaining: snapshot.remaining,
    unlimited: snapshot.limit === null,
    reset_at: snapshot.reset_at,
    daily_limit: snapshot.daily_limit,
    daily_used: snapshot.daily_used,
  }
}

export async function buildUsageReport({
  db,
  userId,
  origin = 'https://scholarcal.com',
  now = new Date(),
}: {
  db: any
  userId: string
  origin?: string
  now?: Date
}): Promise<UsageReport> {
  if (!userId) throw new Error('buildUsageReport requires an owner id')
  const tier = await resolveFreshBillingTier(userId)
  const week = weeklyWindow(now)

  const [policyResult, usageResult, youtube, playlists] = await Promise.all([
    db.from('feature_policy')
      .select('feature,enabled,weekly_quota')
      .eq('billing_tier', tier)
      .in('feature', WEEKLY_FEATURES),
    db.from('feature_weekly_usage')
      .select('feature,used_units')
      .eq('user_id', userId)
      .eq('week_start', week.start)
      .in('feature', WEEKLY_FEATURES),
    mediaUsageSnapshot(db, userId, tier, 'youtube_single', now),
    mediaUsageSnapshot(db, userId, tier, 'youtube_playlist', now),
  ])
  if (policyResult.error) throw new Error(`USAGE_POLICY_LOOKUP_FAILED:${policyResult.error.message}`)
  if (usageResult.error) throw new Error(`USAGE_LOOKUP_FAILED:${usageResult.error.message}`)

  const policies = new Map<string, { enabled: boolean; weekly_quota: number | null }>(
    (policyResult.data ?? []).map((row: any) => [String(row.feature), { enabled: row.enabled === true, weekly_quota: row.weekly_quota ?? null }]),
  )
  const usage = new Map<string, number>(
    (usageResult.data ?? []).map((row: any) => [String(row.feature), Number(row.used_units) || 0]),
  )

  const weekly: UsageAllowance[] = WEEKLY_FEATURES.map((feature) => {
    const policy = policies.get(feature)
    // Mirrors reserve_weekly_feature_usage: a missing or disabled policy is a
    // zero allowance; a null quota on an enabled policy is unlimited.
    const limit = !policy || !policy.enabled ? 0 : policy.weekly_quota
    const used = usage.get(feature) ?? 0
    const publicFeature = publicWeeklyUsageFeature(feature)
    return {
      feature: publicFeature,
      label: LABELS[publicFeature] ?? publicFeature,
      period: limit === null ? 'unlimited' : 'week',
      limit,
      used,
      remaining: limit === null ? null : Math.max(0, limit - used),
      unlimited: limit === null,
      reset_at: week.resetAt,
    }
  })

  const recommended = recommendedUpgrade(tier)
  let upgrade: UsageReport['upgrade'] = null
  if (recommended) {
    const url = new URL('/pricing', origin)
    url.searchParams.set('checkout', `${recommended}_monthly`)
    url.searchParams.set('source', 'api')
    upgrade = {
      recommended_plan: recommended,
      recommended_plan_name: PLAN_CATALOG[recommended].name,
      upgrade_url: url.toString(),
    }
  }

  return {
    success: true,
    tier: { key: tier, name: billingTierDisplayName(tier), plan: publicPlanTierForBillingTier(tier) },
    week: { start: week.start, reset_at: week.resetAt, resets: 'Monday 00:00 UTC' },
    allowances: [
      ...weekly,
      mediaAllowance('youtube_summaries', youtube),
      mediaAllowance('playlist_ingestions', playlists),
    ],
    capabilities: {
      knowledge_search: canUseKnowledgeSearch(tier),
      booking_branding: tierHasCapability(tier, 'bookingBranding'),
    },
    upgrade,
    plans: PLAN_TIERS.map((plan) => ({
      key: plan,
      name: PLAN_CATALOG[plan].name,
      monthly_price_usd: PLAN_CATALOG[plan].monthlyPrice,
      annual_price_usd: PLAN_CATALOG[plan].annualPrice,
      weekly: { ...PLAN_CATALOG[plan].weekly },
      knowledge_search: canUseKnowledgeSearch(plan),
      booking_branding: tierHasCapability(plan, 'bookingBranding'),
    })),
  }
}
