import { describe, expect, it } from 'vitest'
import { buildCallSlots } from './bookingSlots'

const TZ = 'America/New_York'
// Monday 2026-08-03, 08:00 local (12:00Z) — before business hours open.
const NOW = new Date('2026-08-03T12:00:00.000Z')

describe('buildCallSlots', () => {
  it('slices free windows into fixed-length slots', () => {
    const slots = buildCallSlots([], {
      timezone: TZ,
      now: NOW,
      durationMinutes: 30,
      leadTimeHours: 0,
      daysAhead: 1,
      maxSlots: 4,
    })

    expect(slots).toHaveLength(4)
    for (const slot of slots) {
      const minutes =
        (new Date(slot.end).getTime() - new Date(slot.start).getTime()) / 60_000
      expect(minutes).toBe(30)
    }
    // Slots step by the call duration, not by an arbitrary grid.
    const first = new Date(slots[0].start).getTime()
    const second = new Date(slots[1].start).getTime()
    expect(second - first).toBe(30 * 60_000)
  })

  it('never offers a slot overlapping a busy span', () => {
    const busy = [
      // 09:00–12:00 local on the first day.
      { start_time: '2026-08-03T13:00:00.000Z', end_time: '2026-08-03T16:00:00.000Z' },
    ]

    const slots = buildCallSlots(busy, {
      timezone: TZ,
      now: NOW,
      durationMinutes: 30,
      leadTimeHours: 0,
      daysAhead: 1,
      maxSlots: 20,
    })

    const busyStart = new Date(busy[0].start_time).getTime()
    const busyEnd = new Date(busy[0].end_time).getTime()
    for (const slot of slots) {
      const s = new Date(slot.start).getTime()
      const e = new Date(slot.end).getTime()
      expect(s < busyEnd && e > busyStart).toBe(false)
    }
    expect(slots.length).toBeGreaterThan(0)
  })

  it('honours lead time so prospects cannot book an imminent call', () => {
    const slots = buildCallSlots([], {
      timezone: TZ,
      now: NOW,
      durationMinutes: 30,
      leadTimeHours: 24,
      daysAhead: 3,
      maxSlots: 10,
    })

    const earliest = NOW.getTime() + 24 * 60 * 60 * 1000
    expect(slots.length).toBeGreaterThan(0)
    for (const slot of slots) {
      expect(new Date(slot.start).getTime()).toBeGreaterThanOrEqual(earliest)
    }
  })

  it('excludes slots already requested by someone else', () => {
    const base = buildCallSlots([], {
      timezone: TZ,
      now: NOW,
      durationMinutes: 30,
      leadTimeHours: 0,
      daysAhead: 1,
      maxSlots: 3,
    })

    const taken = base[0].start
    const remaining = buildCallSlots([], {
      timezone: TZ,
      now: NOW,
      durationMinutes: 30,
      leadTimeHours: 0,
      daysAhead: 1,
      maxSlots: 3,
      takenStarts: [taken],
    })

    expect(remaining.map((s) => s.start)).not.toContain(taken)
  })

  it('ignores all-day entries, which do not consume schedulable time', () => {
    const withHoliday = buildCallSlots(
      [
        {
          start_time: '2026-08-03T04:00:00.000Z',
          end_time: '2026-08-04T04:00:00.000Z',
          all_day: true,
        },
      ],
      { timezone: TZ, now: NOW, durationMinutes: 30, leadTimeHours: 0, daysAhead: 1, maxSlots: 5 },
    )

    expect(withHoliday.length).toBeGreaterThan(0)
  })

  it('spreads slots across many days rather than filling the first one', () => {
    // A global-only cap consumed the whole allowance on day one: a 9-to-5 day
    // holds 16 half-hour slots, so a cap of 18 produced one full day plus two
    // stray times and hid the rest of the horizon entirely.
    const slots = buildCallSlots([], {
      timezone: TZ,
      now: NOW,
      durationMinutes: 30,
      leadTimeHours: 0,
      daysAhead: 14,
      maxPerDay: 4,
      maxSlots: 400,
    })

    const days = new Set(
      slots.map((s) => new Date(s.start).toLocaleDateString('en-CA', { timeZone: TZ })),
    )
    expect(days.size).toBeGreaterThan(5)
    for (const day of days) {
      const onDay = slots.filter(
        (s) => new Date(s.start).toLocaleDateString('en-CA', { timeZone: TZ }) === day,
      )
      expect(onDay.length).toBeLessThanOrEqual(4)
    }
  })

  it('offers times a month out, not just the next couple of days', () => {
    const slots = buildCallSlots([], {
      timezone: TZ,
      now: NOW,
      durationMinutes: 30,
      leadTimeHours: 0,
      daysAhead: 28,
      maxPerDay: 16,
      maxSlots: 400,
    })

    const furthest = Math.max(...slots.map((s) => new Date(s.start).getTime()))
    const daysOut = (furthest - NOW.getTime()) / 86_400_000
    expect(daysOut).toBeGreaterThan(20)
  })

  it('returns nothing for a non-positive duration instead of looping forever', () => {
    expect(
      buildCallSlots([], { timezone: TZ, now: NOW, durationMinutes: 0, daysAhead: 1 }),
    ).toEqual([])
  })
})
