import { describe, expect, it } from 'vitest'
import { findAlternativeTimes, AlternativeTimeFinder } from './alternativeFinder'

// ── Helpers ──────────────────────────────────────────────────────────

type ExistingEvent = { start_time: string; end_time: string }

function makeEvent(start: string, end: string): ExistingEvent {
  return { start_time: start, end_time: end }
}

// Fixed dates: 2026-03-09 (Monday) through 2026-03-13 (Friday)
// 2026-03-14 is Saturday, 2026-03-15 is Sunday

describe('findAlternativeTimes', () => {
  it('TC-AF-01: empty calendar returns first slot at work start', () => {
    const slots = findAlternativeTimes(
      [],
      60,
      { start: '2026-03-09T00:00:00', end: '2026-03-09T23:59:00' },
    )
    expect(slots.length).toBeGreaterThanOrEqual(1)
    // First slot starts at 9:00 AM
    const firstSlot = new Date(slots[0].start)
    expect(firstSlot.getHours()).toBe(9)
    expect(firstSlot.getMinutes()).toBe(0)
    // Duration is 60 minutes
    const endSlot = new Date(slots[0].end)
    expect(endSlot.getTime() - firstSlot.getTime()).toBe(60 * 60000)
  })

  it('TC-AF-02: packed day returns no slots', () => {
    // Fully booked 9-17
    const events = [makeEvent('2026-03-09T09:00:00', '2026-03-09T17:00:00')]
    const slots = findAlternativeTimes(
      events,
      60,
      { start: '2026-03-09T00:00:00', end: '2026-03-09T23:59:00' },
    )
    expect(slots).toHaveLength(0)
  })

  it('TC-AF-03: weekends excluded by default', () => {
    // Search window covers Saturday and Sunday only
    const slots = findAlternativeTimes(
      [],
      60,
      { start: '2026-03-14T00:00:00', end: '2026-03-15T23:59:00' },
    )
    expect(slots).toHaveLength(0)
  })

  it('TC-AF-04: multiple days searched when first day is full', () => {
    // Monday fully booked, Tuesday open
    const events = [makeEvent('2026-03-09T09:00:00', '2026-03-09T17:00:00')]
    const slots = findAlternativeTimes(
      events,
      60,
      { start: '2026-03-09T00:00:00', end: '2026-03-10T23:59:00' },
    )
    expect(slots.length).toBeGreaterThanOrEqual(1)
    // First available slot should be on Tuesday (March 10)
    const slotDate = new Date(slots[0].start)
    expect(slotDate.getDate()).toBe(10)
  })

  it('TC-AF-05: duration longer than gap skips that gap', () => {
    // Two events with 30min gap, looking for 60min slot
    const events = [
      makeEvent('2026-03-09T09:00:00', '2026-03-09T12:00:00'),
      makeEvent('2026-03-09T12:30:00', '2026-03-09T17:00:00'),
    ]
    const slots = findAlternativeTimes(
      events,
      60,
      { start: '2026-03-09T00:00:00', end: '2026-03-09T23:59:00' },
    )
    // The only gap is 30min (12:00-12:30) which is too short for 60min
    expect(slots).toHaveLength(0)
  })

  it('TC-AF-06: respects maxResults preference', () => {
    // Empty week, lots of slots available
    const slots = findAlternativeTimes(
      [],
      30,
      { start: '2026-03-09T00:00:00', end: '2026-03-13T23:59:00' },
      { maxResults: 3 },
    )
    expect(slots).toHaveLength(3)
  })

  it('TC-AF-07: clamps to search window boundaries', () => {
    // Search window starts at 11:00, should not suggest 9:00 slot
    const slots = findAlternativeTimes(
      [],
      60,
      { start: '2026-03-09T11:00:00', end: '2026-03-09T23:59:00' },
      { maxResults: 1 },
    )
    expect(slots).toHaveLength(1)
    const slotStart = new Date(slots[0].start)
    expect(slotStart.getHours()).toBe(11)
  })

  it('TC-AF-08: all-day busy moves to next day', () => {
    // Monday and Tuesday fully booked, Wednesday open
    const events = [
      makeEvent('2026-03-09T09:00:00', '2026-03-09T17:00:00'),
      makeEvent('2026-03-10T09:00:00', '2026-03-10T17:00:00'),
    ]
    const slots = findAlternativeTimes(
      events,
      60,
      { start: '2026-03-09T00:00:00', end: '2026-03-11T23:59:00' },
      { maxResults: 1 },
    )
    expect(slots).toHaveLength(1)
    const slotDate = new Date(slots[0].start)
    expect(slotDate.getDate()).toBe(11) // Wednesday
  })

  it('TC-AF-09: AlternativeTimeFinder applies constructor-bound preferences by default, per-call override wins', () => {
    const finder = new AlternativeTimeFinder({ maxResults: 1 })
    // Monday through Wednesday: up to 3 conflict-free business days available.
    const window = { start: '2026-03-09T00:00:00', end: '2026-03-11T23:59:00' }

    const usesDefaults = finder.find([], 60, window)
    expect(usesDefaults).toHaveLength(1)
    expect(usesDefaults).toEqual(findAlternativeTimes([], 60, window, { maxResults: 1 }))

    const overridden = finder.find([], 60, window, { maxResults: 3 })
    expect(overridden).toHaveLength(3)
  })
})
