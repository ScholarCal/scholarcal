import { describe, expect, it } from 'vitest'
import { buildMonthWindow, monthKey, selectDominantMonth, shouldPrependOnPull } from '../../../lib/monthScroll'

/**
 * The calendar kept opening on a month in the past.
 *
 * CalendarScreen is unmounted on every tab switch and mounted again on the way
 * back, so the month window is rebuilt constantly. It used to start one month
 * before the anchor, which meant that whenever the scroll-to-anchor did not
 * take — a container with no height yet, on the first layout pass after mount —
 * scrollTop stayed at 0 and the calendar sat on last month. After someone had
 * scrolled up far enough to prepend, the first entry was several months back,
 * which is how September became June.
 */
describe('the month window', () => {
  it('TC-MONTH-1: starts at the anchor month, so a failed scroll lands on today', () => {
    const september = new Date(2026, 8, 20)
    expect(monthKey(buildMonthWindow(september, 0, 3)[0])).toBe('2026-09')
  })

  it('TC-MONTH-2: still reaches forward, so scrolling down does not stall', () => {
    const window = buildMonthWindow(new Date(2026, 8, 20), 0, 3)
    expect(window.map(monthKey)).toEqual(['2026-09', '2026-10', '2026-11', '2026-12'])
  })

  it('TC-MONTH-3: crosses a year boundary without skipping a month', () => {
    const window = buildMonthWindow(new Date(2026, 10, 30), 0, 3)
    expect(window.map(monthKey)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
  })
})

describe('selectDominantMonth', () => {
  it('TC-MONTH-4: an unmeasured container reports nothing rather than the first month', () => {
    // Every ratio is 0 while the calendar is off-screen. Answering with a month
    // there would hand the screen whichever key sorted first.
    expect(selectDominantMonth([
      { key: '2026-08', ratio: 0 },
      { key: '2026-09', ratio: 0 },
    ])).toBeNull()
  })

  it('TC-MONTH-5: picks the month actually filling the screen', () => {
    expect(selectDominantMonth([
      { key: '2026-08', ratio: 0.2 },
      { key: '2026-09', ratio: 0.8 },
    ])).toBe('2026-09')
  })
})

describe('loading past months with nothing above the first one', () => {
  it('TC-MONTH-PULL-1: a pull with the top sentinel already in view loads past months', () => {
    // The window starts on this month, so the sentinel is visible from the
    // first paint and the IntersectionObserver never reports it again.
    expect(shouldPrependOnPull({ anchorDone: true, pulledDown: true, topSentinelVisible: true })).toBe(true)
  })

  it('TC-MONTH-PULL-2: never before the anchor scroll, without a pull, or away from the top', () => {
    expect(shouldPrependOnPull({ anchorDone: false, pulledDown: true, topSentinelVisible: true })).toBe(false)
    expect(shouldPrependOnPull({ anchorDone: true, pulledDown: false, topSentinelVisible: true })).toBe(false)
    expect(shouldPrependOnPull({ anchorDone: true, pulledDown: true, topSentinelVisible: false })).toBe(false)
  })
})
