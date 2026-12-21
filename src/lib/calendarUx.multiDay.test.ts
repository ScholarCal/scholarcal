import { describe, expect, it } from 'vitest'
import {
  eventCoveredDayRange,
  eventCoversDay,
  isMultiDayEvent,
  parseEventLocalDate,
} from './calendarUx'

// TZ-robust: derive comparison days from the event's own parsed start so the
// assertions hold regardless of the test runner's local timezone.
function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
}

describe('calendarUx multi-day coverage', () => {
  it('a single timed event covers only its start day', () => {
    const ev = { start_time: '2026-03-02T15:00:00.000Z', end_time: '2026-03-02T16:00:00.000Z' }
    const day = parseEventLocalDate(ev.start_time)
    expect(eventCoversDay(ev, day)).toBe(true)
    expect(eventCoversDay(ev, addDays(day, 1))).toBe(false)
    expect(eventCoversDay(ev, addDays(day, -1))).toBe(false)
    expect(isMultiDayEvent(ev)).toBe(false)
  })

  it('a single all-day event does not spill onto the exclusive next-midnight day', () => {
    // Stored as start 00:00 → next-midnight 00:00 (exclusive) in the user's zone.
    const ev = { start_time: '2026-04-05T04:00:00.000Z', end_time: '2026-04-06T04:00:00.000Z', all_day: true }
    const day = parseEventLocalDate(ev.start_time, true)
    expect(eventCoversDay(ev, day)).toBe(true)
    expect(eventCoversDay(ev, addDays(day, 1))).toBe(false)
    expect(isMultiDayEvent(ev)).toBe(false)
  })

  it('a multi-day all-day trip covers every day from start through its inclusive final day', () => {
    // Jamaica: Jul 21 → Aug 20 inclusive, stored with exclusive Aug 21 end.
    const ev = { start_time: '2026-07-21T04:00:00.000Z', end_time: '2026-08-21T04:00:00.000Z', all_day: true }
    const range = eventCoveredDayRange(ev)
    const start = parseEventLocalDate(ev.start_time, true)
    expect(range.start.getTime()).toBe(start.getTime())
    // Final inclusive day is Aug 20, not the exclusive Aug 21.
    expect(range.end.getTime()).toBe(new Date(2026, 7, 20).getTime())

    expect(eventCoversDay(ev, start)).toBe(true)
    expect(eventCoversDay(ev, new Date(2026, 7, 1))).toBe(true) // a day in the middle
    expect(eventCoversDay(ev, new Date(2026, 7, 20))).toBe(true) // last day
    expect(eventCoversDay(ev, new Date(2026, 7, 21))).toBe(false) // exclusive end
    expect(isMultiDayEvent(ev)).toBe(true)
  })

  it('a multi-day timed event covers each spanned day', () => {
    const ev = { start_time: '2026-05-01T15:00:00.000Z', end_time: '2026-05-03T18:00:00.000Z' }
    const start = parseEventLocalDate(ev.start_time)
    expect(eventCoversDay(ev, start)).toBe(true)
    expect(eventCoversDay(ev, addDays(start, 1))).toBe(true)
    expect(eventCoversDay(ev, addDays(start, 2))).toBe(true)
    expect(eventCoversDay(ev, addDays(start, 3))).toBe(false)
    expect(isMultiDayEvent(ev)).toBe(true)
  })

  it('falls back to the start day when the end is missing or invalid', () => {
    const noEnd = { start_time: '2026-06-10T12:00:00.000Z' }
    const day = parseEventLocalDate(noEnd.start_time)
    expect(eventCoversDay(noEnd, day)).toBe(true)
    expect(eventCoversDay(noEnd, addDays(day, 1))).toBe(false)
  })
})
