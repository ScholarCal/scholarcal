import { describe, expect, it } from 'vitest'
import { parseScheduleIntent, validateIntentTimes } from './validate'

describe('validate.ts', () => {
  it('TC-V-01: Valid ISO datetime passes', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Meeting',
        date: '2026-03-02',
        start_time: '10:00',
        end_time: '10:30',
      },
    })

    const { start, end } = validateIntentTimes(intent)
    expect(start.toISOString()).toContain('2026-03-02')
    expect(end.toISOString()).toContain('2026-03-02')
  })

  it('TC-V-02: Invalid string returns error', () => {
    expect(() =>
      parseScheduleIntent({
        action: 'create',
        event: {
          title: 'Bad',
          date: '2026/03/02',
          start_time: '10:00',
          end_time: '11:00',
        },
      })
    ).toThrow()
  })

  it('TC-V-03: start_time after end_time returns error', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Reverse',
        date: '2026-03-02',
        start_time: '11:00',
        end_time: '10:00',
      },
    })

    expect(() => validateIntentTimes(intent)).toThrow('End time must be after start time')
  })

  it('TC-V-04: A five-minute event is valid', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Short',
        date: '2026-03-02',
        start_time: '10:00',
        end_time: '10:05',
      },
    })

    const { start, end } = validateIntentTimes(intent)
    expect(end.getTime() - start.getTime()).toBe(5 * 60 * 1000)
  })

  it('TC-V-05: Duration at exactly minimum passes', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Exact',
        date: '2026-03-02',
        start_time: '10:00',
        end_time: '10:15',
      },
    })

    const { start, end } = validateIntentTimes(intent)
    expect(end.getTime() - start.getTime()).toBe(15 * 60 * 1000)
  })

  it('TC-V-06: Null/undefined inputs handled gracefully (throws Error)', () => {
    expect(() => parseScheduleIntent(null)).toThrow()
    expect(() => parseScheduleIntent(undefined)).toThrow()
  })

  it('TC-V-08: Timezone-aware times convert correctly to UTC', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Meeting',
        date: '2026-03-25',
        start_time: '15:00',
        end_time: '16:00',
      },
    })

    // EDT = UTC-4, so 15:00 EDT → 19:00 UTC
    const { start, end } = validateIntentTimes(intent, 'America/New_York')
    expect(start.toISOString()).toBe('2026-03-25T19:00:00.000Z')
    expect(end.toISOString()).toBe('2026-03-25T20:00:00.000Z')
  })

  it('TC-V-09: Without timezone, times are treated as UTC', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Meeting',
        date: '2026-03-25',
        start_time: '15:00',
        end_time: '16:00',
      },
    })

    const { start, end } = validateIntentTimes(intent)
    expect(start.toISOString()).toBe('2026-03-25T15:00:00.000Z')
    expect(end.toISOString()).toBe('2026-03-25T16:00:00.000Z')
  })

  it('TC-V-10: Timezone-aware event lands in correct day window for EDT user', () => {
    // Validates the core user scenario: user in EDT says "3pm" → stored as 19:00 UTC
    // → unified events day window (00:00-23:59 EDT = 04:00-03:59Z) includes it.
    // This would fail if validateIntentTimes created the Date without timezone
    // offset, storing 15:00 UTC instead (which still falls in the day window but
    // displays as 11am in EDT — the Bug B root cause).
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Meeting with Professor',
        date: '2026-03-25',
        start_time: '15:00',
        end_time: '16:00',
      },
    })

    const { start, end } = validateIntentTimes(intent, 'America/New_York')

    // 3pm EDT = 19:00 UTC (EDT is UTC-4 in March due to DST)
    expect(start.toISOString()).toBe('2026-03-25T19:00:00.000Z')
    expect(end.toISOString()).toBe('2026-03-25T20:00:00.000Z')

    // Verify the stored UTC time falls within the EDT user's day window
    // EDT day: 2026-03-25 00:00 EDT (04:00Z) to 2026-03-25 23:59 EDT (03:59Z+1)
    const dayStartUtc = new Date('2026-03-25T04:00:00.000Z')
    const dayEndUtc = new Date('2026-03-26T03:59:59.999Z')
    expect(start.getTime()).toBeGreaterThanOrEqual(dayStartUtc.getTime())
    expect(start.getTime()).toBeLessThanOrEqual(dayEndUtc.getTime())
  })

  it('TC-V-07: All-day event (00:00–00:00) uses an exclusive next-midnight end', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: "Ethan's Birthday",
        date: '2026-04-05',
        start_time: '00:00',
        end_time: '00:00',
      },
    })

    const { start, end } = validateIntentTimes(intent)
    expect(intent.action).toBe('create')
    if (intent.action !== 'create') throw new Error('Expected create intent')
    expect(intent.event.end_time).toBe('00:00')
    expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000)
  })

  it('stores an inclusive multi-day trip through the midnight after its final day', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Trip Home',
        date: '2026-07-21',
        end_date: '2026-08-20',
        all_day: true,
      },
    })

    const { start, end } = validateIntentTimes(intent, 'America/New_York')
    expect(start.toISOString()).toBe('2026-07-21T04:00:00.000Z')
    expect(end.toISOString()).toBe('2026-08-21T04:00:00.000Z')
  })

  it('rejects a multi-day range whose inclusive end precedes its start', () => {
    expect(() => parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Backwards trip',
        date: '2026-08-20',
        end_date: '2026-07-21',
        all_day: true,
      },
    })).toThrow('end_date must be on or after date')
  })
})

// ── Events that run past midnight ────────────────────────────────────────────

describe('overnight events', () => {
  /**
   * Reported 2026-08-14: "call Hanna at 9pm, 3 hrs" on the shared calendar was
   * rejected with "End time must be after start time". The end clock 00:00 was
   * pinned to the start date, putting the end nine hours before the start.
   */
  it('TC-V-10: 9pm for three hours ends at midnight the next day', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: { title: 'Call Hanna', date: '2026-08-14', start_time: '21:00', end_time: '00:00' },
    })

    const { start, end } = validateIntentTimes(intent)
    expect(start.toISOString()).toBe('2026-08-14T21:00:00.000Z')
    expect(end.toISOString()).toBe('2026-08-15T00:00:00.000Z')
    expect(end.getTime() - start.getTime()).toBe(3 * 60 * 60 * 1000)
  })

  it('TC-V-11: covers the ordinary overnight shapes', () => {
    const cases: Array<[string, string, number]> = [
      ['22:00', '06:00', 8],   // night shift
      ['20:00', '04:00', 8],   // party
      ['23:30', '00:30', 1],   // just over midnight
      ['19:00', '07:00', 12],  // the longest span still read as overnight
    ]
    for (const [startTime, endTime, hours] of cases) {
      const intent = parseScheduleIntent({
        action: 'create',
        event: { title: 'Overnight', date: '2026-08-14', start_time: startTime, end_time: endTime },
      })
      const { start, end } = validateIntentTimes(intent)
      expect(end.getTime() - start.getTime(), `${startTime}-${endTime}`).toBe(hours * 60 * 60 * 1000)
    }
  })

  it('TC-V-12: a reversed same-day range is still rejected', () => {
    // 11:00 -> 10:00 would be 23 hours read as overnight, which is a typo rather
    // than an event. Rolling it forward would silently create the wrong thing.
    // Note 15:00 -> 02:00 is deliberately NOT here: 11 hours is a long evening,
    // not a mistake, and it is accepted.
    for (const [startTime, endTime] of [['11:00', '10:00'], ['09:00', '08:00'], ['13:00', '12:30']]) {
      const intent = parseScheduleIntent({
        action: 'create',
        event: { title: 'Reversed', date: '2026-08-14', start_time: startTime, end_time: endTime },
      })
      expect(() => validateIntentTimes(intent), `${startTime}-${endTime}`)
        .toThrow('End time must be after start time')
    }
  })

  it('TC-V-13: an explicit end_date is respected rather than second-guessed', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: {
        title: 'Explicit', date: '2026-08-14', end_date: '2026-08-16',
        start_time: '21:00', end_time: '00:00',
      },
    })
    const { end } = validateIntentTimes(intent)
    expect(end.toISOString()).toBe('2026-08-16T00:00:00.000Z')
  })

  it('TC-V-14: a same-day range is untouched', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: { title: 'Normal', date: '2026-08-14', start_time: '13:00', end_time: '14:00' },
    })
    const { start, end } = validateIntentTimes(intent)
    expect(start.toISOString()).toBe('2026-08-14T13:00:00.000Z')
    expect(end.toISOString()).toBe('2026-08-14T14:00:00.000Z')
  })

  it('TC-V-15: works across a timezone offset too', () => {
    const intent = parseScheduleIntent({
      action: 'create',
      event: { title: 'Call Hanna', date: '2026-08-14', start_time: '21:00', end_time: '00:00' },
    })
    const { start, end } = validateIntentTimes(intent, 'America/New_York')
    expect(end.getTime() - start.getTime()).toBe(3 * 60 * 60 * 1000)
  })
})
