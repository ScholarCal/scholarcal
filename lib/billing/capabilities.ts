import {
  billingTierDisplayName,
  PLAN_CATALOG,
  type BillingTier,
  type PlanTier,
} from '@/lib/billing/planCatalog'

/**
 * Plan capabilities that are on/off rather than metered (PRC-004). Weekly
 * allowances live in PLAN_CATALOG; this map is the single place that says
 * which tiers unlock a whole feature.
 *
 * - knowledgeSearch: semantic search over meeting, notes, calendar and mail
 *   history (GET /api/public/v1/search, /related; MCP search_knowledge and
 *   find_related). Indexing runs on every plan so upgrading makes existing
 *   history searchable at once; only retrieval is gated.
 * - bookingBranding: custom booking page logo and background, on Plus and Pro
 *   (every paid tier and dev). Every plan, Free included, can create and share
 *   a booking link; only the branding is paid. The booking branch gates this
 *   in lib/billing/bookingPageBranding.ts; this entry mirrors it so pricing
 *   copy and the usage report read one table.
 * - desktopCompanion: the desktop calendar companion (menu-bar / tray robot
 *   with reminders, one-click meeting recording and live captions), on Plus
 *   and Pro (every paid tier and dev). The companion routes (app/api/companion,
 *   /session) gate on canUseDesktopCompanion. Its "ask about past meetings"
 *   answers (/api/companion/ask) additionally need knowledgeSearch (Pro only).
 */
export type PlanCapability = 'knowledgeSearch' | 'bookingBranding' | 'desktopCompanion'

export const TIER_CAPABILITIES: Record<BillingTier, Record<PlanCapability, boolean>> = {
  free: { knowledgeSearch: false, bookingBranding: false, desktopCompanion: false },
  pro: { knowledgeSearch: false, bookingBranding: true, desktopCompanion: true },
  max: { knowledgeSearch: true, bookingBranding: true, desktopCompanion: true },
  team_pro: { knowledgeSearch: false, bookingBranding: true, desktopCompanion: true },
  team_max: { knowledgeSearch: true, bookingBranding: true, desktopCompanion: true },
  dev: { knowledgeSearch: true, bookingBranding: true, desktopCompanion: true },
}

/** The lowest public plan that unlocks each capability. */
export const CAPABILITY_MINIMUM_PLAN: Record<PlanCapability, PlanTier> = {
  knowledgeSearch: 'max',
  bookingBranding: 'pro',
  desktopCompanion: 'pro',
}

/** Public feature ids used in API error payloads. */
export const CAPABILITY_FEATURE_ID: Record<PlanCapability, string> = {
  knowledgeSearch: 'knowledge_search',
  bookingBranding: 'booking_branding',
  desktopCompanion: 'desktop_companion',
}

const CAPABILITY_LABEL: Record<PlanCapability, string> = {
  knowledgeSearch: 'Searchable meeting, notes and calendar history',
  bookingBranding: 'Custom booking page branding',
  desktopCompanion: 'The desktop calendar companion',
}

export function tierHasCapability(tier: BillingTier | string | null | undefined, capability: PlanCapability): boolean {
  const row = TIER_CAPABILITIES[(tier ?? '') as BillingTier]
  return row ? row[capability] : false
}

/** Semantic knowledge retrieval is Pro-only (internal 'max', team_max, dev). */
export function canUseKnowledgeSearch(tier: BillingTier | string | null | undefined): boolean {
  return tierHasCapability(tier, 'knowledgeSearch')
}

/** The desktop calendar companion is on Plus and Pro (every paid tier and dev). */
export function canUseDesktopCompanion(tier: BillingTier | string | null | undefined): boolean {
  return tierHasCapability(tier, 'desktopCompanion')
}

/** True when the tier's public plan includes this capability (for cards). */
export function planIncludesCapability(plan: PlanTier, capability: PlanCapability): boolean {
  return TIER_CAPABILITIES[plan][capability]
}

/** The next public plan up, or null on the top tier / developer accounts. */
export function recommendedUpgrade(tier: BillingTier | string | null | undefined): PlanTier | null {
  if (tier === 'free') return 'pro'
  if (tier === 'pro' || tier === 'team_pro') return 'max'
  return null
}

export const UPGRADE_REQUIRED = 'UPGRADE_REQUIRED' as const

export type UpgradeRequiredPayload = {
  error: string
  code: typeof UPGRADE_REQUIRED
  feature: string
  tier: string
  tier_name: string
  required_plan: PlanTier
  required_plan_name: string
  upgrade_url: string
}

/**
 * The 403 body for a capability the caller's plan does not include. The
 * checkout value keeps the internal key ('max_monthly') — only names change.
 */
export function upgradeRequiredPayload(
  capability: PlanCapability,
  tier: BillingTier | string,
  origin = 'https://scholarcal.com',
): UpgradeRequiredPayload {
  const requiredPlan = CAPABILITY_MINIMUM_PLAN[capability]
  const requiredName = PLAN_CATALOG[requiredPlan].name
  const url = new URL('/pricing', origin)
  url.searchParams.set('checkout', `${requiredPlan}_monthly`)
  url.searchParams.set('source', 'api')
  return {
    error: `${CAPABILITY_LABEL[capability]} is included with ScholarCal ${requiredName}. Upgrade to use it.`,
    code: UPGRADE_REQUIRED,
    feature: CAPABILITY_FEATURE_ID[capability],
    tier: String(tier),
    tier_name: billingTierDisplayName(String(tier)),
    required_plan: requiredPlan,
    required_plan_name: requiredName,
    upgrade_url: url.toString(),
  }
}
