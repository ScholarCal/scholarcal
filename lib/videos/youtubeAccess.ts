import { BILLING_TIERS, getWeeklyAllowance, type BillingTier } from '../billing/planCatalog'

/**
 * Whether a billing tier may summarize YouTube videos, for the Meetings UI
 * (MTG-020). Derived from PLAN_CATALOG so the hint cannot drift from the
 * plans: a tier with a weekly YouTube allowance (Plus, Pro, their team
 * variants) or an unlimited one (dev) is allowed; Free gets the upgrade hint.
 * The server routes still enforce the real limit (mediaEntitlements).
 *
 * 'unknown' (the tier could not be read) does not block: the server decides.
 */
export type YouTubeSummaryAccess = 'allowed' | 'upgrade' | 'unknown'

export function youTubeSummaryAccess(tier: string | null | undefined): YouTubeSummaryAccess {
  if (typeof tier !== 'string' || !(BILLING_TIERS as readonly string[]).includes(tier)) return 'unknown'
  const allowance = getWeeklyAllowance(tier as BillingTier, 'youtubeSummaries')
  return allowance === null || allowance > 0 ? 'allowed' : 'upgrade'
}

/** The plans named in the Free upgrade hint. */
export const YOUTUBE_SUMMARY_PLAN_LABEL = 'Plus and Pro'

/**
 * Whether Meetings treats a pasted YouTube link as a summary (MTG-020). The
 * server's effective flag (from /api/billing/entitlements, which honours the
 * runtime FEATURE_VIDEO_SUMMARIES) wins; until it is known, or when it could
 * not be read, the build-time flag decides.
 */
export function resolveVideoSummariesEnabled(serverFlag: boolean | null | undefined, buildFlag: boolean): boolean {
  return typeof serverFlag === 'boolean' ? serverFlag : buildFlag
}
