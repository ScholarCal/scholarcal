import { describe, expect, it } from 'vitest'

import {
  billingTierDisplayName,
  getWeeklyAllowance,
  PLAN_CATALOG,
  publicPlanTierForBillingTier,
  WEEKLY_RESET_DAY_UTC,
  WEEKLY_RESET_HOUR_UTC,
} from './planCatalog'

describe('PLAN_CATALOG', () => {
  it('keeps the launch prices and exact weekly allowances in one catalog', () => {
    expect(PLAN_CATALOG).toMatchObject({
      free: {
        name: 'Free',
        monthlyPrice: 0,
        weekly: {
          notes: null,
          meetings: 3,
          transcriptionMinutes: 60,
          aiSchedulingCalls: 10,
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
    })
  })

  it('maps legacy team and developer tiers without duplicating public limits', () => {
    expect(publicPlanTierForBillingTier('team_pro')).toBe('pro')
    expect(publicPlanTierForBillingTier('team_max')).toBe('max')
    expect(getWeeklyAllowance('team_pro', 'youtubeSummaries')).toBe(4)
    expect(getWeeklyAllowance('team_max', 'transcriptionMinutes')).toBe(170)
    // Notes are unlimited on every public tier, not just dev.
    expect(getWeeklyAllowance('team_pro', 'notes')).toBeNull()
    expect(getWeeklyAllowance('dev', 'aiSchedulingCalls')).toBeNull()
  })

  it('TC-PRC-NAME-01: shows internal pro as Plus and max as Pro without renaming keys (PRC-001)', () => {
    expect(billingTierDisplayName('free')).toBe('Free')
    expect(billingTierDisplayName('pro')).toBe('Plus')
    expect(billingTierDisplayName('max')).toBe('Pro')
    expect(billingTierDisplayName('team_pro')).toBe('Team Plus')
    expect(billingTierDisplayName('team_max')).toBe('Team Pro')
    expect(billingTierDisplayName('dev')).toBe('Developer')
    expect(billingTierDisplayName(undefined)).toBe('Free')
    expect(Object.keys(PLAN_CATALOG)).toEqual(['free', 'pro', 'max'])
  })

  it('TC-PRC-QUOTA-01: Free records 3 meetings a week (PRC-002)', () => {
    expect(getWeeklyAllowance('free', 'meetings')).toBe(3)
  })

  it('defines the weekly reset as Monday at 00:00 UTC', () => {
    expect(WEEKLY_RESET_DAY_UTC).toBe(1)
    expect(WEEKLY_RESET_HOUR_UTC).toBe(0)
  })
})
