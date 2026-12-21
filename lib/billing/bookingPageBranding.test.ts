import { describe, expect, it } from 'vitest'
import { BILLING_TIERS } from '@/lib/billing/planCatalog'
import { canCustomizeBookingPage } from './bookingPageBranding'

describe('canCustomizeBookingPage (BKL-006)', () => {
  it('TC-BKL-06: allows every paid tier (Plus, Pro, team variants) and dev, never free', () => {
    const allowed = BILLING_TIERS.filter(tier => canCustomizeBookingPage(tier))
    expect(allowed.sort()).toEqual(['dev', 'max', 'pro', 'team_max', 'team_pro'])
    expect(canCustomizeBookingPage('free')).toBe(false)
  })

  it.each([null, undefined, '', 'MAX', 'enterprise'])('TC-BKL-06: fails closed for %s', (tier) => {
    expect(canCustomizeBookingPage(tier as any)).toBe(false)
  })
})
