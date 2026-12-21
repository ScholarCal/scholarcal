import { describe, expect, it } from 'vitest'
import { buildCounterProposal } from './counterProposal'

const TZ = 'UTC'
// A Monday, 08:00 UTC.
const NOW = new Date('2026-09-21T08:00:00.000Z')
const WEEK = { start: '2026-09-21T00:00:00.000Z', end: '2026-09-25T23:59:00.000Z' }

const base = {
  busy: [] as Array<{ start_time: string; end_time: string }>,
  timezone: TZ,
  durationMinutes: 30,
  timeframe: WEEK,
  now: NOW,
}

describe('buildCounterProposal', () => {
  it('TC-CTR-1: offers free times inside the window that was asked about', () => {
    const slots = buildCounterProposal(base)
    expect(slots).toHaveLength(3)
    for (const slot of slots) {
      const start = Date.parse(slot.start_time)
      expect(start).toBeGreaterThanOrEqual(NOW.getTime())
      expect(Date.parse(slot.end_time)).toBeLessThanOrEqual(Date.parse(WEEK.end))
      expect(Date.parse(slot.end_time) - start).toBe(30 * 60_000)
      expect(slot.timezone).toBe(TZ)
    }
  })

  it('TC-CTR-2: spreads the offers across separate days', () => {
    const days = buildCounterProposal(base).map((slot) => slot.start_time.slice(0, 10))
    expect(new Set(days).size).toBe(3)
  })

  it('TC-CTR-3: never offers a time that overlaps something already booked', () => {
    const busy = [
      { start_time: '2026-09-21T09:00:00.000Z', end_time: '2026-09-21T17:00:00.000Z' },
      { start_time: '2026-09-22T09:00:00.000Z', end_time: '2026-09-22T17:00:00.000Z' },
      { start_time: '2026-09-23T09:00:00.000Z', end_time: '2026-09-23T20:00:00.000Z' },
    ]
    const slots = buildCounterProposal({ ...base, busy })
    expect(slots.length).toBeGreaterThan(0)
    for (const slot of slots) {
      const start = Date.parse(slot.start_time)
      const end = Date.parse(slot.end_time)
      for (const span of busy) {
        const busyStart = Date.parse(span.start_time)
        const busyEnd = Date.parse(span.end_time)
        expect(start < busyEnd && end > busyStart).toBe(false)
      }
    }
  })

  it('TC-CTR-4: never offers back a time the other side already proposed', () => {
    const first = buildCounterProposal(base)[0]
    const slots = buildCounterProposal({ ...base, exclude: [{ start_time: first.start_time }] })
    expect(slots.map((slot) => slot.start_time)).not.toContain(first.start_time)
  })

  it('TC-CTR-5: offers nothing rather than something in the past', () => {
    expect(buildCounterProposal({
      ...base,
      timeframe: { start: '2026-08-01T00:00:00.000Z', end: '2026-08-05T00:00:00.000Z' },
    })).toEqual([])
  })

  it('TC-CTR-6: a fully booked window yields no counter at all', () => {
    const slots = buildCounterProposal({
      ...base,
      timeframe: { start: '2026-09-21T00:00:00.000Z', end: '2026-09-21T23:59:00.000Z' },
      busy: [{ start_time: '2026-09-21T00:00:00.000Z', end_time: '2026-09-22T00:00:00.000Z' }],
    })
    expect(slots).toEqual([])
  })

  it('TC-CTR-7: a meeting too long for any gap is not offered', () => {
    const slots = buildCounterProposal({
      ...base,
      durationMinutes: 600,
      timeframe: { start: '2026-09-22T00:00:00.000Z', end: '2026-09-22T23:59:00.000Z' },
      busy: [
        { start_time: '2026-09-22T11:00:00.000Z', end_time: '2026-09-22T12:00:00.000Z' },
        { start_time: '2026-09-22T15:00:00.000Z', end_time: '2026-09-22T16:00:00.000Z' },
      ],
    })
    expect(slots).toEqual([])
  })

  it('TC-CTR-8: offers start on a quarter hour', () => {
    const slots = buildCounterProposal({ ...base, now: new Date('2026-09-21T09:07:00.000Z') })
    for (const slot of slots) {
      expect(new Date(slot.start_time).getUTCMinutes() % 15).toBe(0)
    }
  })

  it('TC-CTR-9: respects the requested count, and returns them in time order', () => {
    const slots = buildCounterProposal({ ...base, maxSlots: 2 })
    expect(slots).toHaveLength(2)
    expect(Date.parse(slots[0].start_time)).toBeLessThan(Date.parse(slots[1].start_time))
  })

  it('TC-CTR-10: leaves a buffer around existing events when asked', () => {
    const slots = buildCounterProposal({
      ...base,
      bufferMinutes: 30,
      timeframe: { start: '2026-09-22T00:00:00.000Z', end: '2026-09-22T23:59:00.000Z' },
      busy: [{ start_time: '2026-09-22T09:00:00.000Z', end_time: '2026-09-22T14:00:00.000Z' }],
    })
    // Nothing may begin inside the half hour that follows the 14:00 finish.
    for (const slot of slots) {
      const start = Date.parse(slot.start_time)
      expect(start).toBeGreaterThanOrEqual(Date.parse('2026-09-22T14:30:00.000Z'))
    }
  })

  it('TC-CTR-11: a malformed or inverted window offers nothing rather than guessing', () => {
    expect(buildCounterProposal({ ...base, timeframe: { start: 'not a date', end: WEEK.end } })).toEqual([])
    expect(buildCounterProposal({ ...base, timeframe: { start: WEEK.end, end: WEEK.start } })).toEqual([])
    expect(buildCounterProposal({ ...base, durationMinutes: 0 })).toEqual([])
    expect(buildCounterProposal({ ...base, maxSlots: 0 })).toEqual([])
  })

  it('TC-CTR-13: a window entirely on a later day is still searched', () => {
    // Storm's live proposal b517030e: asked on the 17th for a 60-minute
    // meeting inside 09:00-14:00 on the 18th, with 09:00 and 13:00 already
    // proposed. The day count used to round down to "today", so the window
    // was never scanned and the counter came back empty.
    const slots = buildCounterProposal({
      ...base,
      durationMinutes: 60,
      now: new Date('2026-09-17T14:30:00.000Z'),
      timeframe: { start: '2026-09-18T09:00:00.000Z', end: '2026-09-18T14:00:00.000Z' },
      bufferMinutes: 15,
      exclude: [
        { start_time: '2026-09-18T09:00:00.000Z' },
        { start_time: '2026-09-18T13:00:00.000Z' },
      ],
    })
    expect(slots.length).toBeGreaterThan(0)
    for (const slot of slots) {
      expect(slot.start_time.slice(0, 10)).toBe('2026-09-18')
      expect(Date.parse(slot.start_time)).toBeGreaterThanOrEqual(Date.parse('2026-09-18T09:00:00.000Z'))
      expect(Date.parse(slot.end_time)).toBeLessThanOrEqual(Date.parse('2026-09-18T14:00:00.000Z'))
    }
    expect(slots.map((slot) => slot.start_time)).not.toContain('2026-09-18T09:00:00.000Z')
  })

  it('TC-CTR-12: doubles up on a day only when there are not enough days', () => {
    const slots = buildCounterProposal({
      ...base,
      timeframe: { start: '2026-09-22T00:00:00.000Z', end: '2026-09-22T23:59:00.000Z' },
      busy: [{ start_time: '2026-09-22T12:00:00.000Z', end_time: '2026-09-22T13:00:00.000Z' }],
    })
    expect(slots.length).toBeGreaterThan(1)
    expect(new Set(slots.map((slot) => slot.start_time.slice(0, 10))).size).toBe(1)
  })
})
