import { describe, expect, it } from 'vitest'

import { PLAN_CATALOG } from '../../../lib/billing/planCatalog'
import {
  catalogPlanPrice,
  nativeSubscriptionPlan,
  normalizeNativePlanTier,
  weeklyPlanBenefits,
} from './nativeSubscriptionCatalog'

describe('native subscription catalog', () => {
  it('derives product keys and prices from the shared launch catalog', () => {
    expect(nativeSubscriptionPlan('pro', 'monthly')).toBe('pro_monthly')
    expect(nativeSubscriptionPlan('max', 'annual')).toBe('max_annual')
    expect(catalogPlanPrice('pro', 'monthly')).toBe('$3.99')
    expect(catalogPlanPrice('max', 'annual')).toBe('$79.00')
  })

  it('renders every weekly allowance from the shared catalog', () => {
    // Free has no video allowance, so those lines are omitted rather than
    // advertising a zero.
    expect(weeklyPlanBenefits('free')).toEqual([
      'Unlimited notes',
      `${PLAN_CATALOG.free.weekly.meetings} recorded meetings per week`,
      `${PLAN_CATALOG.free.weekly.transcriptionMinutes} transcription minutes per week`,
      `${PLAN_CATALOG.free.weekly.aiSchedulingCalls} AI scheduling calls per week`,
    ])
    expect(weeklyPlanBenefits('max')[1]).toBe('20 recorded meetings per week')
  })

  it('never advertises a feature the iOS app does not have', () => {
    // The paywall used to sell YouTube summaries and playlist ingestion on the
    // paid tiers. The app has no surface for either, and the feature is blocked
    // upstream regardless — selling it inside the app it is missing from is an
    // App Store review risk as well as a lie to the buyer.
    for (const tier of ['free', 'pro', 'max'] as const) {
      for (const benefit of weeklyPlanBenefits(tier)) {
        expect(benefit).not.toMatch(/youtube|playlist/i)
      }
    }
  })

  it('maps provider-neutral team tiers into the three-plan native display', () => {
    expect(normalizeNativePlanTier('team_max')).toBe('max')
    expect(normalizeNativePlanTier('team_pro')).toBe('pro')
    expect(normalizeNativePlanTier('unexpected')).toBe('free')
  })
})
