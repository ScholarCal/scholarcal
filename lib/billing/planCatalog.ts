export const PLAN_TIERS = ['free', 'pro', 'max'] as const

export type PlanTier = (typeof PLAN_TIERS)[number]

/**
 * Billing tiers that can appear in legacy APIs and entitlement records. Team
 * tiers intentionally inherit the matching public launch plan; developer
 * accounts remain unlimited.
 */
export const BILLING_TIERS = [
  ...PLAN_TIERS,
  'team_pro',
  'team_max',
  'dev',
] as const

export type BillingTier = (typeof BILLING_TIERS)[number]

export type WeeklyAllowances = {
  /**
   * null = unlimited. Notes are plain text and cost us almost nothing to store,
   * and rationing them makes people hesitate over the one action we most want
   * them taking. They are not what anyone pays for.
   */
  notes: number | null
  meetings: number
  transcriptionMinutes: number
  aiSchedulingCalls: number
  /**
   * The paid features. Scheduling alone cannot carry a subscription — anyone can
   * point their own agent at the API and get it, which is the point of the agent
   * skill. Video is what actually costs money to run (download, transcribe,
   * summarise), so it is what the tiers are drawn around.
   *
   * DISPLAY ONLY. Enforcement lives in lib/billing/mediaEntitlements.ts, which
   * gates daily and monthly rather than weekly. These are the weekly figures
   * those caps work out to, and mediaEntitlements is the source of truth — if
   * you change one, change the other, or the pricing page starts lying.
   *
   * Sized from the unit cost, not from what sounds generous. Assuming ~80% of
   * videos have usable captions (free) and the rest need Whisper at $0.006/min,
   * plus summarisation tokens, a video-equivalent costs roughly $0.08 — and a
   * playlist is not one of those, it is however many items it contains.
   *
   * At the previous Max (16 videos + 4 playlists/week) that came to ~70% of net
   * revenue, leaving Max with about the same absolute margin as Pro: the upgrade
   * doubled our cost and earned us nothing. At 10 + 2 it is ~39%, and Max earns
   * roughly twice Pro's margin, which is the point of a higher tier.
   */
  youtubeSummaries: number
  playlists: number
}

export type WeeklyAllowanceKey = keyof WeeklyAllowances

export type PlanCatalogEntry = {
  /**
   * The name users see. Internal tier keys are stable and never shown: 'pro'
   * is sold as Plus and 'max' as Pro (PRC-001). Stripe price env vars, App
   * Store product ids, checkout query values and DB tiers keep the old keys.
   */
  name: string
  monthlyPrice: number
  annualPrice: number
  weekly: WeeklyAllowances
}

/**
 * The public launch catalog. Annual plans cost ten monthly payments (two
 * months free) and every usage allowance resets weekly.
 */
export const PLAN_CATALOG: Record<PlanTier, PlanCatalogEntry> = {
  free: {
    name: 'Free',
    monthlyPrice: 0,
    annualPrice: 0,
    weekly: {
      notes: null,
      // Three recordings a week (PRC-002). Enough to evaluate recording; the
      // fourth start is the upgrade moment.
      meetings: 3,
      // Stopgap caps sized to transcription cost until credits replace weekly
      // minutes (PRC-006): 60 / 75 / 170 minutes a week.
      transcriptionMinutes: 60,
      aiSchedulingCalls: 10,
      // Video is the paid line. Free gets none of it.
      youtubeSummaries: 0,
      playlists: 0,
    },
  },
  pro: {
    name: 'Plus',
    monthlyPrice: 3.99,
    annualPrice: 39,
    weekly: {
      notes: null,
      // Eight recordings with a looser per-meeting length than Free.
      meetings: 8,
      transcriptionMinutes: 75,
      aiSchedulingCalls: 60,
      youtubeSummaries: 4,
      playlists: 1,
    },
  },
  max: {
    name: 'Pro',
    monthlyPrice: 7.99,
    annualPrice: 79,
    weekly: {
      notes: null,
      meetings: 20,
      transcriptionMinutes: 170,
      aiSchedulingCalls: 250,
      youtubeSummaries: 10,
      playlists: 2,
    },
  },
}

/** Monday 00:00 UTC. Allowances do not roll over. */
export const WEEKLY_RESET_DAY_UTC = 1
export const WEEKLY_RESET_HOUR_UTC = 0

export function publicPlanTierForBillingTier(tier: BillingTier): PlanTier | null {
  if (tier === 'team_pro') return 'pro'
  if (tier === 'team_max') return 'max'
  if (tier === 'dev') return null
  return tier
}

/**
 * null means unlimited: every allowance on the developer tier, and notes on
 * every tier (feature_policy.weekly_quota NULL on an enabled row, PRC-002).
 */
export function getWeeklyAllowance(
  tier: BillingTier,
  allowance: WeeklyAllowanceKey,
): number | null {
  const publicTier = publicPlanTierForBillingTier(tier)
  return publicTier === null ? null : PLAN_CATALOG[publicTier].weekly[allowance]
}

/**
 * User-visible plan name for any billing tier (PRC-001). Use this instead of
 * capitalising the internal key: internal 'pro' is Plus and 'max' is Pro.
 */
export function billingTierDisplayName(tier: string | null | undefined): string {
  switch ((tier ?? '').trim().toLowerCase()) {
    case 'pro': return PLAN_CATALOG.pro.name
    case 'max': return PLAN_CATALOG.max.name
    case 'team_pro': return `Team ${PLAN_CATALOG.pro.name}`
    case 'team_max': return `Team ${PLAN_CATALOG.max.name}`
    case 'dev': return 'Developer'
    default: return PLAN_CATALOG.free.name
  }
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`
}
