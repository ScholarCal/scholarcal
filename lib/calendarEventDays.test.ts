import { describe, expect, it } from 'vitest'
import {
  eventCoveredDayRange,
  eventCoversDay,
  eventDaysInRange,
  eventOverlapsDayRange,
  isMultiDayEvent,
  groupEventsByDay,
  localDayKey,
} from './calendarEventDays'

/**
 * These guard the bug that hid multi-day "trip" blocks on the phone: the mobile
 * views bucketed by start day, so a span appeared only on its first day and
 * disappeared entirely once it began before the visible window.
 */

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min)
const iso = (y: number, m: number, d: number, h = 0, min = 0) => local(y, m, d, h, min).toISOString()

describe('eventDaysInRange', () => {
  it('returns every day of a timed multi-day span', () => {
    const trip = { start_time: iso(2026, 6, 3, 9), end_time: iso(2026, 6, 8, 17) }
    const days = eventDaysInRange(trip, local(2026, 6, 1), local(2026, 6, 30))
    expect(days.map((day) => day.getDate())).toEqual([3, 4, 5, 6, 7, 8])
  })

  it('clips to the visible window for a span that started earlier', () => {
    // The regression: a trip beginning in the previous month rendered nowhere.
    const trip = { start_time: iso(2026, 5, 28, 9), end_time: iso(2026, 6, 4, 17) }
    const days = eventDaysInRange(trip, local(2026, 6, 1), local(2026, 6, 30))
    expect(days.map((day) => day.getDate())).toEqual([1, 2, 3, 4])
  })

  it('returns a single day for a same-day event', () => {
    const lunch = { start_time: iso(2026, 6, 3, 12), end_time: iso(2026, 6, 3, 13) }
    expect(eventDaysInRange(lunch, local(2026, 6, 1), local(2026, 6, 30))).toHaveLength(1)
  })

  it('excludes the exclusive end midnight of an all-day span', () => {
    // An all-day Jun 3–5 is stored ending at Jun 6 midnight; it covers 3 days.
    const conference = { start_time: '2026-06-03', end_time: '2026-06-06', all_day: true }
    const days = eventDaysInRange(conference, local(2026, 6, 1), local(2026, 6, 30))
    expect(days.map((day) => day.getDate())).toEqual([3, 4, 5])
  })

  it('returns nothing when the span misses the window entirely', () => {
    const trip = { start_time: iso(2026, 4, 1), end_time: iso(2026, 4, 5) }
    expect(eventDaysInRange(trip, local(2026, 6, 1), local(2026, 6, 30))).toEqual([])
  })

  it('steps by calendar date across a DST transition', () => {
    // US DST springs forward Mar 8 2026. Stepping by 24h would skip or repeat.
    const trip = { start_time: '2026-03-06', end_time: '2026-03-11', all_day: true }
    const days = eventDaysInRange(trip, local(2026, 3, 1), local(2026, 3, 31))
    expect(days.map((day) => day.getDate())).toEqual([6, 7, 8, 9, 10])
    days.forEach((day) => expect(day.getHours()).toBe(0))
  })
})

describe('eventOverlapsDayRange', () => {
  it('is true for a span that only touches the window at its edges', () => {
    const trip = { start_time: iso(2026, 5, 28), end_time: iso(2026, 6, 1, 9) }
    expect(eventOverlapsDayRange(trip, local(2026, 6, 1), local(2026, 6, 7))).toBe(true)
  })

  it('is false for a span that ends before the window', () => {
    const trip = { start_time: iso(2026, 5, 20), end_time: iso(2026, 5, 25) }
    expect(eventOverlapsDayRange(trip, local(2026, 6, 1), local(2026, 6, 7))).toBe(false)
  })
})

describe('eventCoveredDayRange / eventCoversDay / isMultiDayEvent', () => {
  it('treats a timed event ending exactly at midnight as closing the prior day', () => {
    const overnight = { start_time: iso(2026, 6, 3, 20), end_time: iso(2026, 6, 4, 0) }
    const { start, end } = eventCoveredDayRange(overnight)
    expect(start.getDate()).toBe(3)
    expect(end.getDate()).toBe(3)
    expect(isMultiDayEvent(overnight)).toBe(false)
  })

  it('covers an interior day of a span', () => {
    const trip = { start_time: iso(2026, 6, 3, 9), end_time: iso(2026, 6, 8, 17) }
    expect(eventCoversDay(trip, local(2026, 6, 5))).toBe(true)
    expect(eventCoversDay(trip, local(2026, 6, 9))).toBe(false)
  })

  it('falls back to the start day when the end is missing or unparseable', () => {
    expect(eventCoveredDayRange({ start_time: iso(2026, 6, 3, 9) }).end.getDate()).toBe(3)
    expect(eventCoveredDayRange({ start_time: iso(2026, 6, 3, 9), end_time: 'nonsense' }).end.getDate()).toBe(3)
  })
})

describe('groupEventsByDay', () => {
  it('puts a single-day event in exactly its own bucket', () => {
    const byDay = groupEventsByDay([{ start_time: '2026-11-04T14:00:00', end_time: '2026-11-04T15:00:00' }])
    expect(Array.from(byDay.keys())).toEqual(['2026-11-04'])
  })

  it('fans a multi-day event across every day it covers, matching eventCoversDay', () => {
    const trip = { start_time: '2026-11-03', end_time: '2026-11-06', all_day: true }
    const byDay = groupEventsByDay([trip])
    const keys = Array.from(byDay.keys()).sort()
    expect(keys).toEqual(['2026-11-03', '2026-11-04', '2026-11-05'])
    for (const key of keys) {
      const [y, m, d] = key.split('-').map(Number)
      expect(eventCoversDay(trip, new Date(y, m - 1, d))).toBe(true)
    }
    expect(byDay.has('2026-11-06')).toBe(false)
  })

  it('keeps events in input order inside a day and shares one object across days', () => {
    const first = { start_time: '2026-11-04T09:00:00', end_time: '2026-11-04T10:00:00', title: 'a' }
    const second = { start_time: '2026-11-04T11:00:00', end_time: '2026-11-04T12:00:00', title: 'b' }
    const byDay = groupEventsByDay([first, second])
    expect(byDay.get('2026-11-04')?.map((e) => e.title)).toEqual(['a', 'b'])
    expect(byDay.get('2026-11-04')?.[0]).toBe(first)
  })

  it('skips unparseable starts and caps a runaway span instead of looping', () => {
    const byDay = groupEventsByDay([
      { start_time: 'not a date', end_time: '2026-11-04T10:00:00' },
      { start_time: '2026-01-01T00:00:00', end_time: '2999-01-01T00:00:00' },
    ])
    expect(byDay.size).toBeLessThanOrEqual(366)
    expect(byDay.has('2026-01-01')).toBe(true)
  })

  it('localDayKey zero-pads month and day', () => {
    expect(localDayKey(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})
