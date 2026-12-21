import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { slideActivePager, slideTarget } from './HorizontalPeriodPager'

describe('TC-CAL-SLIDE: arrows and wheel notches slide the horizontal calendar', () => {
  it('a one-period slide lands on the neighbouring page of the three-page strip', () => {
    expect(slideTarget(800, 1)).toBe(1600)
    expect(slideTarget(800, -1)).toBe(0)
    expect(slideTarget(800, 5)).toBe(1600)
  })

  it('with no pager on screen the caller falls back to changing the date', () => {
    expect(slideActivePager(1)).toBe(false)
  })

  it('wheel notches and the arrow buttons use the smooth slide, not an instant jump', () => {
    const pager = readFileSync(new URL('./HorizontalPeriodPager.tsx', import.meta.url), 'utf8')
    expect(pager).toMatch(/behavior: prefersReducedMotion\(\) \? 'auto' : 'smooth'/)
    expect(pager).toMatch(/Math\.abs\(amount\) >= strip\.clientWidth\) slideActivePager\(amount\)/)
    const dashboard = readFileSync(new URL('../../../../app/(app)/dashboard/page.tsx', import.meta.url), 'utf8')
    expect(dashboard).toMatch(/scrollDirection === 'horizontal' && slideActivePager\(-1\)/)
    expect(dashboard).toMatch(/scrollDirection === 'horizontal' && slideActivePager\(1\)/)
  })
})
