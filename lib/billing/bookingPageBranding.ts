import type { BillingTier } from '@/lib/billing/planCatalog'

/**
 * The one gate for booking-page branding (custom logo, background image and
 * colour; BKL-006). Every user can create and share a booking link; branding
 * is what the paid plans add: Plus and Pro (internal 'pro' and 'max', plus
 * their team variants) and the internal dev tier. Every caller — the owner API,
 * the public page, and the manager UI via the API — goes through this helper
 * and the mapping changes in exactly one place.
 */
const BOOKING_PAGE_BRANDING_TIERS: ReadonlySet<string> = new Set<BillingTier>(['pro', 'max', 'team_pro', 'team_max', 'dev'])

/** Plan name shown in the upgrade prompt; keep in step with the tier set above. */
export const BOOKING_PAGE_BRANDING_PLAN_LABEL = 'Plus'

export function canCustomizeBookingPage(tier: BillingTier | string | null | undefined): boolean {
  return typeof tier === 'string' && BOOKING_PAGE_BRANDING_TIERS.has(tier)
}
