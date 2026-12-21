import { describe, expect, it } from 'vitest'
import { buildBookingSlots } from './slots'

const NOW = new Date('2026-08-03T12:00:00.000Z')
const TIMEZONE = 'America/New_York'

describe('buildBookingSlots', () => {
  it('uses the automatic workday and lead-time defaults when the owner has no preferences', () => {
    const slots = buildBookingSlots({ busy: [], timezone: TIMEZONE, durationMinutes: 30, now: NOW })

    expect(slots.length).toBeGreaterThan(0)
    expect(new Date(slots[0].start).getTime()).toBeGreaterThanOrEqual(NOW.getTime() + 12 * 60 * 60 * 1000)
  })

  it('honours the owner availability window and excludes reserved starts', () => {
    const initial = buildBookingSlots({
      busy: [], timezone: TIMEZONE, durationMinutes: 30, now: NOW,
      rules: { dayStartHour: 13, dayEndHour: 15, daysAhead: 1, leadTimeHours: 0 },
    })
    const slots = buildBookingSlots({
      busy: [], timezone: TIMEZONE, durationMinutes: 30, now: NOW, takenStarts: [initial[0].start],
      rules: { dayStartHour: 13, dayEndHour: 15, daysAhead: 1, leadTimeHours: 0 },
    })

    expect(initial).toHaveLength(4)
    expect(slots.map((slot) => slot.start)).not.toContain(initial[0].start)
    for (const slot of slots) expect(new Date(slot.start).getUTCHours()).toBeGreaterThanOrEqual(17)
  })
})
