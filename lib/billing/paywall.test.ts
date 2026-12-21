import { describe, expect, it } from 'vitest'

import { buildPaywallModel } from './paywall'
import type { UsageLimitPayload } from './usageLimit'

const FREE_MEETINGS: UsageLimitPayload = {
  code: 'USAGE_LIMIT_REACHED',
  feature: 'recorded_meetings',
  tier: 'free',
  limit: 3,
  used: 3,
  remaining: 0,
  reset_at: '2026-11-23T00:00:00.000Z',
  upgrade_url: '/pricing?checkout=pro_monthly',
  recommended_plan: 'pro',
}
const reset = () => 'Mon, Nov 23, 12:00 AM'

describe('upgrade paywall model (PRC-005)', () => {
  it('TC-PRC-PAY-01: a Free user blocked on the 4th meeting sees Plus and Pro with checkout links', () => {
    const model = buildPaywallModel(FREE_MEETINGS, reset)
    expect(model.title).toBe("You've used your 3 free meetings this week")
    expect(model.description).toBe('Free includes 3 recorded meetings each week. Your allowance resets Mon, Nov 23, 12:00 AM. Upgrade to keep recording right away.')
    expect(model.plans.map((plan) => [plan.name, plan.monthlyPrice, plan.annualPrice, plan.recommended])).toEqual([
      ['Plus', '$3.99', '$39', true],
      ['Pro', '$7.99', '$79', false],
    ])
    expect(model.plans[0].href).toBe('/pricing?checkout=pro_monthly&source=limit&feature=meetings_recorded')
    expect(model.plans[1].href).toBe('/pricing?checkout=max_monthly&source=limit&feature=meetings_recorded')
    expect(model.plans[0].highlights[0]).toBe('8 recorded meetings / week')
    expect(model.plans[1].highlights[0]).toBe('20 recorded meetings / week')
  })

  it('TC-PRC-PAY-02: a Plus user only sees Pro; Pro and developer accounts see no upsell', () => {
    const plus = buildPaywallModel({ ...FREE_MEETINGS, tier: 'pro', limit: 8, used: 8, recommended_plan: 'max' }, reset)
    expect(plus.title).toBe("You've recorded all 8 meetings included this week")
    expect(plus.description).toContain('Plus includes 8 recorded meetings')
    expect(plus.plans.map((plan) => plan.name)).toEqual(['Pro'])
    expect(plus.plans[0].recommended).toBe(true)

    const top = buildPaywallModel({ ...FREE_MEETINGS, tier: 'max', limit: 20, used: 20, recommended_plan: null }, reset)
    expect(top.plans).toEqual([])
    expect(top.description).toContain('You are on the highest plan.')
  })

  it('TC-PRC-PAY-03: other weekly limits get a generic title', () => {
    const model = buildPaywallModel({ ...FREE_MEETINGS, feature: 'ai_scheduling', limit: 10, used: 10 }, reset)
    expect(model.title).toBe("You've reached this week's AI scheduling calls limit")
    expect(model.plans[0].href).toContain('feature=ai_scheduling')
  })
})
