import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ params: new URLSearchParams() }))
vi.mock('next/navigation', () => ({ useSearchParams: () => state.params }))
// Stand-in card: shows the interval it is given and the plan key its checkout
// button (and a retry after a failed checkout) would send.
vi.mock('./PricingCard', () => ({
  PricingCard: (props: any) => {
    const key = props.interval === 'annual' && props.checkout?.annualPlanKey ? props.checkout.annualPlanKey : props.checkout?.planKey ?? 'none'
    return React.createElement('article', { 'data-tier': props.tier, 'data-interval': props.interval ?? 'own', 'data-plan-key': key })
  },
}))

import { PricingPlans } from './PricingPlans'
import { intervalForCheckoutParam } from './pricingInterval'
import type { PricingCardProps } from './PricingCard'

const PLANS: PricingCardProps[] = [
  { tier: 'Free', price: '$0', description: 'Free', features: [], cta: { label: 'Start', href: '/auth/signin' } },
  { tier: 'Plus', price: '$3.99', annualPrice: '$39', description: 'Plus', features: [], cta: { label: 'Get Plus', href: '/pricing' }, checkout: { planKey: 'pro_monthly', annualPlanKey: 'pro_annual' } },
  { tier: 'Pro', price: '$7.99', annualPrice: '$79', description: 'Pro', features: [], cta: { label: 'Get Pro', href: '/pricing' }, checkout: { planKey: 'max_monthly', annualPlanKey: 'max_annual' } },
]
const render = () => renderToStaticMarkup(<PricingPlans plans={PLANS} />)
const checkedRadio = (html: string) => html.match(/role="radio" aria-checked="true"[^>]*>(Monthly|Annual)/)?.[1]

describe('intervalForCheckoutParam (PRC-003)', () => {
  it('TC-PRC-INT-01: annual keys mean annual, monthly keys monthly, anything else nothing', () => {
    expect(intervalForCheckoutParam(PLANS, 'pro_annual')).toBe('annual')
    expect(intervalForCheckoutParam(PLANS, 'max_annual')).toBe('annual')
    expect(intervalForCheckoutParam(PLANS, 'pro_monthly')).toBe('monthly')
    expect(intervalForCheckoutParam(PLANS, 'enterprise_seat')).toBeNull()
    expect(intervalForCheckoutParam(PLANS, null)).toBeNull()
    expect(intervalForCheckoutParam(PLANS, '')).toBeNull()
  })
})

describe('PricingPlans interval from ?checkout= (PRC-003)', () => {
  beforeEach(() => { state.params = new URLSearchParams() })

  it('TC-PRC-INT-02: defaults to monthly without a checkout param', () => {
    const html = render()
    expect(checkedRadio(html)).toBe('Monthly')
    expect(html).toContain('data-tier="Plus" data-interval="monthly" data-plan-key="pro_monthly"')
  })

  it('TC-PRC-INT-03: ?checkout=pro_annual starts the page on annual, so every card (and a retry) uses the annual key', () => {
    state.params = new URLSearchParams('checkout=pro_annual')
    const html = render()
    expect(checkedRadio(html)).toBe('Annual')
    expect(html).toContain('data-tier="Plus" data-interval="annual" data-plan-key="pro_annual"')
    expect(html).toContain('data-tier="Pro" data-interval="annual" data-plan-key="max_annual"')
    expect(html).not.toContain('data-interval="monthly"')
  })

  it('TC-PRC-INT-04: a monthly or unknown checkout key leaves the page on monthly', () => {
    state.params = new URLSearchParams('checkout=max_monthly')
    expect(checkedRadio(render())).toBe('Monthly')
    state.params = new URLSearchParams('checkout=bogus')
    expect(checkedRadio(render())).toBe('Monthly')
  })

  it('TC-PRC-INT-05: every card is controlled by the page switch', () => {
    state.params = new URLSearchParams('checkout=pro_annual')
    expect(render()).not.toContain('data-interval="own"')
  })
})
