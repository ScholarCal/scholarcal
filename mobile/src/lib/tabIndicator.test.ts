import { describe, expect, it } from 'vitest'
import { indicatorCenterPx, indicatorOffset, tabIndexAtPosition } from './tabIndicator'

// A 400px bar starting at x=0 with four tabs: each tab is 100px wide.
const bar = { left: 0, width: 400, count: 4 }

describe('tabIndexAtPosition', () => {
  it('TC-TAB-1: maps a thumb to the tab beneath it', () => {
    expect(tabIndexAtPosition(50, bar)).toBe(0)
    expect(tabIndexAtPosition(150, bar)).toBe(1)
    expect(tabIndexAtPosition(250, bar)).toBe(2)
    expect(tabIndexAtPosition(350, bar)).toBe(3)
  })

  it('TC-TAB-2: a thumb past either end means the nearest tab, not none', () => {
    // Fingers overshoot the bar constantly; the bubble must not jump away or
    // compute a negative index.
    expect(tabIndexAtPosition(-40, bar)).toBe(0)
    expect(tabIndexAtPosition(999, bar)).toBe(3)
  })

  it('TC-TAB-3: boundaries belong to the tab they start', () => {
    expect(tabIndexAtPosition(0, bar)).toBe(0)
    expect(tabIndexAtPosition(100, bar)).toBe(1)
    expect(tabIndexAtPosition(399, bar)).toBe(3)
  })

  it('TC-TAB-4: a bar with no layout yet has no answer, which is not tab zero', () => {
    expect(tabIndexAtPosition(50, { left: 0, width: 0, count: 4 })).toBeNull()
    expect(tabIndexAtPosition(50, { left: 0, width: 400, count: 0 })).toBeNull()
    expect(tabIndexAtPosition(Number.NaN, bar)).toBeNull()
  })

  it('TC-TAB-5: an offset bar measures from its own left edge', () => {
    const inset = { left: 20, width: 400, count: 4 }
    expect(tabIndexAtPosition(30, inset)).toBe(0)
    expect(tabIndexAtPosition(130, inset)).toBe(1)
  })
})

describe('indicatorOffset', () => {
  it('TC-TAB-6: keeps the bubble inside the bar whatever it is handed', () => {
    expect(indicatorOffset(2, 4)).toBe(2)
    expect(indicatorOffset(-1, 4)).toBe(0)
    expect(indicatorOffset(9, 4)).toBe(3)
    expect(indicatorOffset(0, 0)).toBe(0)
  })
})

describe('indicatorCenterPx', () => {
  it('TC-TAB-7: at rest the lens sits on the tab centre', () => {
    expect(indicatorCenterPx({ dragX: null, restIndex: 0 }, bar)).toBe(50)
    expect(indicatorCenterPx({ dragX: null, restIndex: 3 }, bar)).toBe(350)
  })

  it('TC-TAB-8: while dragging it follows the thumb continuously, not tab by tab', () => {
    // The whole complaint: snapping to whole tabs made the glass travel in
    // steps. Two nearby positions inside one tab must give two positions.
    expect(indicatorCenterPx({ dragX: 120, restIndex: 0 }, bar)).toBe(120)
    expect(indicatorCenterPx({ dragX: 137, restIndex: 0 }, bar)).toBe(137)
  })

  it('TC-TAB-9: it never escapes the bar', () => {
    expect(indicatorCenterPx({ dragX: -80, restIndex: 0 }, bar)).toBe(0)
    expect(indicatorCenterPx({ dragX: 9999, restIndex: 0 }, bar)).toBe(400)
  })

  it('TC-TAB-11: a lens with width stops half a lens short of each edge', () => {
    // Clamping the centre to the bar edges still let half the glass hang out
    // past the end tabs, which is what bulged.
    const lens = { lensWidth: 70 }
    expect(indicatorCenterPx({ dragX: -80, restIndex: 0, ...lens }, bar)).toBe(35)
    expect(indicatorCenterPx({ dragX: 9999, restIndex: 0, ...lens }, bar)).toBe(365)
  })

  it('TC-TAB-12: the end tabs still pull the lens as far as it can go', () => {
    const lens = { lensWidth: 70 }
    // Tab 0 centres at 50 and tab 3 at 350; both clear the 35/365 limits, so
    // resting on an end tab is unaffected by the clamp.
    expect(indicatorCenterPx({ dragX: null, restIndex: 0, ...lens }, bar)).toBe(50)
    expect(indicatorCenterPx({ dragX: null, restIndex: 3, ...lens }, bar)).toBe(350)
  })

  it('TC-TAB-13: a lens wider than the bar parks in the middle rather than inverting', () => {
    expect(indicatorCenterPx({ dragX: 10, restIndex: 0, lensWidth: 900 }, bar)).toBe(200)
  })

  it('TC-TAB-10: an unlaid-out bar parks it at zero rather than NaN', () => {
    expect(indicatorCenterPx({ dragX: 50, restIndex: 0 }, { left: 0, width: 0, count: 4 })).toBe(0)
  })
})
