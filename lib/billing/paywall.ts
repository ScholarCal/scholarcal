import { billingTierDisplayName, formatUsd, PLAN_CATALOG } from './planCatalog'
import { upgradeHighlights } from './planFeatures'
import {
  formatUsageReset,
  normalizeUsageFeature,
  safeUpgradeUrl,
  usageFeatureLabel,
  type UsageLimitPayload,
} from './usageLimit'

/**
 * View model for the upgrade paywall shown when a weekly allowance blocks an
 * action (PRC-005) — first used for the Free tier's 4th meeting start. Plan
 * names, prices and highlights come from PLAN_CATALOG; checkout links keep the
 * internal keys (?checkout=pro_monthly is Plus, max_monthly is Pro).
 */

export type PaywallPlanOption = {
  plan: 'pro' | 'max'
  name: string
  monthlyPrice: string
  annualPrice: string
  highlights: string[]
  recommended: boolean
  href: string
}

export type PaywallModel = {
  title: string
  description: string
  resetLabel: string
  plans: PaywallPlanOption[]
}

function plansAbove(tier: string): Array<'pro' | 'max'> {
  if (tier === 'free') return ['pro', 'max']
  if (tier === 'pro' || tier === 'team_pro') return ['max']
  return []
}

export function buildPaywallModel(
  limit: UsageLimitPayload,
  formatReset: (resetAt: string) => string = formatUsageReset,
): PaywallModel {
  const tier = limit.tier.trim().toLowerCase()
  const tierName = billingTierDisplayName(tier)
  const label = usageFeatureLabel(limit.feature)
  const resetLabel = formatReset(limit.reset_at)
  const isMeetings = normalizeUsageFeature(limit.feature) === 'meetings'

  const title = isMeetings
    ? tier === 'free'
      ? `You've used your ${limit.limit} free ${limit.limit === 1 ? 'meeting' : 'meetings'} this week`
      : `You've recorded all ${limit.limit} meetings included this week`
    : `You've reached this week's ${label} limit`

  const upgradeLine = plansAbove(tier).length > 0
    ? `Upgrade to keep ${isMeetings ? 'recording' : 'going'} right away.`
    : 'You are on the highest plan.'

  return {
    title,
    description: `${tierName} includes ${limit.limit} ${label} each week. Your allowance resets ${resetLabel}. ${upgradeLine}`,
    resetLabel,
    plans: plansAbove(tier).map((plan) => ({
      plan,
      name: PLAN_CATALOG[plan].name,
      monthlyPrice: formatUsd(PLAN_CATALOG[plan].monthlyPrice),
      annualPrice: `$${PLAN_CATALOG[plan].annualPrice}`,
      highlights: upgradeHighlights(plan),
      recommended: plan === limit.recommended_plan,
      href: safeUpgradeUrl({
        feature: limit.feature,
        upgrade_url: `/pricing?checkout=${plan}_monthly`,
        recommended_plan: plan,
      }),
    })),
  }
}
