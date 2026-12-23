import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { footerLift } from './chatWidgetPosition'

describe('MKT-005: the chat launcher stays clear of the footer links', () => {
  it('TC-MKT-005-01: stays in its corner while the footer is below the fold', () => {
    expect(footerLift(1200, 900)).toBe(0)
    expect(footerLift(900, 900)).toBe(0)
  })

  it('TC-MKT-005-02: rises by exactly the visible part of the footer', () => {
    expect(footerLift(700, 900)).toBe(200)
    expect(footerLift(500.4, 900)).toBe(400)
    expect(footerLift(-50, 900)).toBe(950)
  })

  it('TC-MKT-005-03: bad measurements never move the launcher', () => {
    expect(footerLift(Number.NaN, 900)).toBe(0)
    expect(footerLift(500, Number.POSITIVE_INFINITY)).toBe(0)
  })

  it('TC-MKT-005-04: the widget applies the lift to the footer the layout renders', () => {
    const widget = readFileSync('src/components/marketing/MarketingChatWidget.tsx', 'utf8')
    const footer = readFileSync('src/components/marketing/MarketingFooter.tsx', 'utf8')
    expect(footer).toMatch(/<footer[^>]*data-marketing-footer/)
    expect(widget).toContain("querySelector<HTMLElement>('[data-marketing-footer]')")
    expect(widget).toContain('footerLift(')
    expect(widget).toMatch(/translateY\(-\$\{lift\}px\)/)
  })
})
