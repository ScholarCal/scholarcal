/**
 * Billing Gates — per-feature access control based on billing tier.
 * Enforces usage limits for gated features.
 */

import { getWeeklyAllowance, type BillingTier } from '@/lib/billing/planCatalog'

export type { BillingTier } from '@/lib/billing/planCatalog'

// ---------- Types ----------

export type Feature =
  | 'gmail_clean'
  | 'gmail_send'
  | 'ai_scheduling'
  | 'email_drafting'
  | 'study_tracker_advanced'
  | 'inbox_triage_llm'
  | 'agent_api'

export type AccessResult = {
  allowed: boolean
  limit: number
  remaining: number | null // null = unlimited
  reason?: string
}

// ---------- Limits ----------

type LegacyFeature = Exclude<Feature, 'ai_scheduling'>

/** Existing email, inbox, study, and agent limits retain their own periods. */
const LEGACY_LIMITS: Record<BillingTier, Partial<Record<LegacyFeature, number>>> = {
  free: {
    gmail_clean: 25,          // per sync run
    gmail_send: 3,            // per day
    email_drafting: 5,        // per day
    study_tracker_advanced: 0, // blocked
    inbox_triage_llm: 0,      // no LLM triage
    agent_api: 100,           // 100 calls/day
  },
  pro: {
    gmail_clean: 100,
    gmail_send: 50,
    email_drafting: 50,
    study_tracker_advanced: 1, // allowed (1 = boolean gate)
    inbox_triage_llm: 20,
    agent_api: 10000,
  },
  max: {
    gmail_clean: 500,
    gmail_send: 200,
    email_drafting: -1,
    study_tracker_advanced: 1,
    inbox_triage_llm: 100,
    agent_api: -1,            // unlimited
  },
  team_pro: {
    gmail_clean: 100,
    gmail_send: 50,
    email_drafting: 50,
    study_tracker_advanced: 1,
    inbox_triage_llm: 20,
    agent_api: 10000,
  },
  team_max: {
    gmail_clean: 500,
    gmail_send: 200,
    email_drafting: -1,
    study_tracker_advanced: 1,
    inbox_triage_llm: 100,
    agent_api: -1,            // unlimited
  },
  dev: {
    gmail_clean: -1,
    gmail_send: -1,
    email_drafting: -1,
    study_tracker_advanced: 1,
    inbox_triage_llm: -1,
    agent_api: -1,
  },
}

function featureLimit(tier: BillingTier, feature: Feature): number | undefined {
  if (feature === 'ai_scheduling') {
    return getWeeklyAllowance(tier, 'aiSchedulingCalls') ?? -1
  }
  return LEGACY_LIMITS[tier]?.[feature]
}

// ---------- Core ----------

/**
 * Check if a feature is accessible for the given tier and current usage.
 * @param tier - user's billing tier
 * @param feature - feature to check
 * @param currentUsage - how many times the feature has been used in the current period
 * @returns AccessResult with allowed status and remaining quota
 */
export function checkFeatureAccess(
  tier: BillingTier,
  feature: Feature,
  currentUsage: number = 0,
): AccessResult {
  const limit = featureLimit(tier, feature)

  // Feature not in tier config → denied
  if (limit === undefined || limit === 0) {
    return {
      allowed: false,
      limit: 0,
      remaining: 0,
      reason: `${feature} is not available on the ${tier} plan`,
    }
  }

  // -1 = unlimited
  if (limit === -1) {
    return { allowed: true, limit: -1, remaining: null }
  }

  // Boolean gate (1 = allowed regardless of usage)
  if (limit === 1 && (feature === 'study_tracker_advanced')) {
    return { allowed: true, limit: 1, remaining: null }
  }

  // Usage-based gate
  const remaining = Math.max(0, limit - currentUsage)
  if (remaining <= 0) {
    const period = feature === 'ai_scheduling' ? 'week' : 'period'
    return {
      allowed: false,
      limit,
      remaining: 0,
      reason: `${feature} limit reached (${limit} per ${period} on ${tier} plan)`,
    }
  }

  return { allowed: true, limit, remaining }
}

/** Get the limit for a feature on a given tier. Returns 0 if blocked, -1 if unlimited. */
export function getFeatureLimit(tier: BillingTier, feature: Feature): number {
  return featureLimit(tier, feature) ?? 0
}

/** Check if a tier is at least as high as another. */
export function tierAtLeast(actual: BillingTier, required: BillingTier): boolean {
  const order: BillingTier[] = ['free', 'pro', 'max']
  const teamOrder: BillingTier[] = ['free', 'team_pro', 'team_max']

  if (actual === 'dev') return true

  const isTeam = actual.startsWith('team_')
  const rank = isTeam ? teamOrder : order
  return rank.indexOf(actual) >= rank.indexOf(required)
}
