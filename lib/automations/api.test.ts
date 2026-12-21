import { describe, expect, it } from 'vitest'

import { planLimitsForTier } from './api'

describe('automation plan limits', () => {
  it('exposes the launch AI scheduling allowances as weekly caps', () => {
    expect(planLimitsForTier('free').assistant_schedule_weekly_cap).toBe(10)
    expect(planLimitsForTier('pro').assistant_schedule_weekly_cap).toBe(60)
    expect(planLimitsForTier('max').assistant_schedule_weekly_cap).toBe(250)
    expect(planLimitsForTier('team_pro').assistant_schedule_weekly_cap).toBe(60)
    expect(planLimitsForTier('team_max').assistant_schedule_weekly_cap).toBe(250)
    expect(planLimitsForTier('dev').assistant_schedule_weekly_cap).toBeNull()

    expect(planLimitsForTier('free')).not.toHaveProperty('assistant_schedule_daily_cap')
  })

  it('preserves the existing email and inbox automation limits', () => {
    expect(planLimitsForTier('free')).toMatchObject({
      gmail_clean_max_items: 120,
      gmail_clean_max_mutations: 100,
      gmail_send_enabled: false,
      gmail_send_daily_cap: 0,
    })
    expect(planLimitsForTier('team_max')).toMatchObject({
      gmail_clean_max_items: 1500,
      gmail_clean_max_mutations: 1200,
      gmail_send_enabled: true,
      gmail_send_daily_cap: 400,
    })
  })
})
