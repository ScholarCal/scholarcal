import { describe, expect, it } from 'vitest'
import { calendarPeriodLabel, settledPageOffset, shiftCalendarPeriod, weekRange } from './periodPaging'

const d = (y: number, m: number, day: number) => new Date(y, m - 1, day, 9, 30)
const ymd = (date: Date) => [date.getFullYear(), date.getMonth() + 1, date.getDate()]

describe('shiftCalendarPeriod', () => {
  it('TC-CAL-P1: steps a month without overflowing short months', () => {
    expect(ymd(shiftCalendarPeriod('month', d(2026, 1, 31), 1))).toEqual([2026, 2, 28])
    expect(ymd(shiftCalendarPeriod('month', d(2026, 3, 31), -1))).toEqual([2026, 2, 28])
    expect(ymd(shiftCalendarPeriod('month', d(2026, 12, 15), 1))).toEqual([2027, 1, 15])
    expect(ymd(shiftCalendarPeriod('month', d(2024, 1, 31), 1))).toEqual([2024, 2, 29])
  })

  it('TC-CAL-P2: steps weeks and days, and keeps the time of day', () => {
    expect(ymd(shiftCalendarPeriod('week', d(2026, 9, 15), 1))).toEqual([2026, 9, 22])
    expect(ymd(shiftCalendarPeriod('day', d(2026, 9, 30), 1))).toEqual([2026, 10, 1])
    const moved = shiftCalendarPeriod('day', d(2026, 9, 15), -1)
    expect([moved.getHours(), moved.getMinutes()]).toEqual([9, 30])
  })
})

describe('weekRange and calendarPeriodLabel', () => {
  it('TC-CAL-P3: labels each view the way the header shows it', () => {
    expect(ymd(weekRange(d(2026, 9, 15)).start)).toEqual([2026, 9, 13])
    expect(calendarPeriodLabel('month', d(2026, 9, 15), d(2026, 8, 1), 'en-US')).toBe('August 2026')
    expect(calendarPeriodLabel('week', d(2026, 9, 15), d(2026, 9, 1), 'en-US')).toBe('Sep 13 – 19, 2026')
    expect(calendarPeriodLabel('week', d(2026, 9, 29), d(2026, 9, 1), 'en-US')).toBe('Sep 27 – Oct 3, 2026')
    expect(calendarPeriodLabel('day', d(2026, 9, 15), d(2026, 9, 1), 'en-US')).toBe('Tue, Sep 15, 2026')
  })
})

describe('settledPageOffset', () => {
  it('TC-CAL-P4: reads a snapped horizontal pager as previous, stay, or next', () => {
    expect(settledPageOffset(1000, 1000)).toBe(0)
    expect(settledPageOffset(0, 1000)).toBe(-1)
    expect(settledPageOffset(2000, 1000)).toBe(1)
    expect(settledPageOffset(1200, 1000)).toBe(0)
    expect(settledPageOffset(500, 0)).toBe(0)
  })
})
