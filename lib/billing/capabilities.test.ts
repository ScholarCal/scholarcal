import { describe, expect, it } from 'vitest'

import {
  canUseDesktopCompanion,
  canUseKnowledgeSearch,
  recommendedUpgrade,
  TIER_CAPABILITIES,
  tierHasCapability,
  upgradeRequiredPayload,
} from './capabilities'
import { BILLING_TIERS } from './planCatalog'

describe('plan capabilities (PRC-004)', () => {
  it('TC-PRC-CAP-01: knowledge search is Pro-only: max, team_max and dev', () => {
    const allowed = BILLING_TIERS.filter((tier) => canUseKnowledgeSearch(tier))
    expect(allowed).toEqual(['max', 'team_max', 'dev'])
    expect(canUseKnowledgeSearch('unknown-tier')).toBe(false)
    expect(canUseKnowledgeSearch(null)).toBe(false)
  })

  it('TC-PRC-CAP-02: booking branding is on Plus and Pro (every paid tier and dev), not Free', () => {
    expect(BILLING_TIERS.filter((tier) => tierHasCapability(tier, 'bookingBranding'))).toEqual(['pro', 'max', 'team_pro', 'team_max', 'dev'])
    expect(Object.keys(TIER_CAPABILITIES).sort()).toEqual([...BILLING_TIERS].sort())
  })

  it('TC-PRC-CAP-05: the desktop calendar companion is on Plus and Pro (every paid tier and dev), not Free', () => {
    expect(BILLING_TIERS.filter((tier) => canUseDesktopCompanion(tier))).toEqual(['pro', 'max', 'team_pro', 'team_max', 'dev'])
    expect(canUseDesktopCompanion('unknown-tier')).toBe(false)
    expect(canUseDesktopCompanion(null)).toBe(false)
    expect(upgradeRequiredPayload('desktopCompanion', 'free', 'https://scholarcal.com')).toMatchObject({
      feature: 'desktop_companion',
      required_plan: 'pro',
      required_plan_name: 'Plus',
      upgrade_url: 'https://scholarcal.com/pricing?checkout=pro_monthly&source=api',
    })
  })

  it('TC-PRC-CAP-03: the upgrade payload names Pro and keeps the internal checkout key', () => {
    expect(upgradeRequiredPayload('knowledgeSearch', 'pro', 'https://scholarcal.com')).toEqual({
      error: 'Searchable meeting, notes and calendar history is included with ScholarCal Pro. Upgrade to use it.',
      code: 'UPGRADE_REQUIRED',
      feature: 'knowledge_search',
      tier: 'pro',
      tier_name: 'Plus',
      required_plan: 'max',
      required_plan_name: 'Pro',
      upgrade_url: 'https://scholarcal.com/pricing?checkout=max_monthly&source=api',
    })
  })

  it('TC-PRC-CAP-04: recommends the next plan up', () => {
    expect(recommendedUpgrade('free')).toBe('pro')
    expect(recommendedUpgrade('pro')).toBe('max')
    expect(recommendedUpgrade('team_pro')).toBe('max')
    expect(recommendedUpgrade('max')).toBeNull()
    expect(recommendedUpgrade('dev')).toBeNull()
  })
})
