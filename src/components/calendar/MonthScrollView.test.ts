import { describe, expect, it } from 'vitest'

import {
  buildMonthWindow,
  calculatePrependedScrollTop,
  selectDominantMonth,
} from '@/lib/monthScroll'

describe('MonthScrollView helpers', () => {
  it('builds a month window starting at the anchor month (forward-only)', () => {
    const months = buildMonthWindow(new Date('2026-03-16T12:00:00.000Z'))

    expect(months.map((month) => month.toISOString().slice(0, 10))).toEqual([
      '2026-03-01',
      '2026-04-01',
      '2026-05-01',
    ])
  })

  it('can build a stable anchored window with prior months already loaded', () => {
    const months = buildMonthWindow(new Date('2026-07-16T12:00:00.000Z'), 3, 2)

    expect(months.map((month) => month.toISOString().slice(0, 10))).toEqual([
      '2026-04-01',
      '2026-05-01',
      '2026-06-01',
      '2026-07-01',
      '2026-08-01',
      '2026-09-01',
    ])
  })

  it('preserves the visible position when months are prepended', () => {
    expect(calculatePrependedScrollTop(240, 1200, 1860)).toBe(900)
  })

  it('does not move backward when scroll height is unchanged', () => {
    expect(calculatePrependedScrollTop(240, 1200, 1200)).toBe(240)
  })
})

describe('selectDominantMonth', () => {
  it('picks the month with the highest intersection ratio', () => {
    expect(
      selectDominantMonth([
        { key: '2026-07', ratio: 0.8 },
        { key: '2026-08', ratio: 0.35 },
      ]),
    ).toBe('2026-07')
  })

  it('breaks ties by choosing the chronologically earliest month', () => {
    expect(
      selectDominantMonth([
        { key: '2026-09', ratio: 0.5 },
        { key: '2026-07', ratio: 0.5 },
        { key: '2026-08', ratio: 0.5 },
      ]),
    ).toBe('2026-07')
  })

  it('returns null when no month reaches the minimum ratio', () => {
    expect(
      selectDominantMonth([
        { key: '2026-07', ratio: 0.1 },
        { key: '2026-08', ratio: 0.29 },
      ]),
    ).toBeNull()
  })

  it('ignores months whose ratio has dropped to zero', () => {
    expect(
      selectDominantMonth([
        { key: '2026-07', ratio: 0 },
        { key: '2026-08', ratio: 0.6 },
      ]),
    ).toBe('2026-08')
  })

  it('returns null for an empty list', () => {
    expect(selectDominantMonth([])).toBeNull()
  })

  it('honors a custom minimum ratio', () => {
    expect(
      selectDominantMonth([{ key: '2026-07', ratio: 0.2 }], 0.1),
    ).toBe('2026-07')
  })
})
