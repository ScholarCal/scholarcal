import { describe, expect, it } from 'vitest'
import {
  buildMicrosoftGraphRecurrence,
  microsoftCalendarDate,
} from './microsoftRecurrence'

describe('Microsoft Graph recurrence mapping', () => {
  it('maps the report-derived Monday/Friday August series without losing occurrences', () => {
    expect(buildMicrosoftGraphRecurrence({
      recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO,FR;UNTIL=20260831',
      startTime: '2026-08-04T02:00:00Z',
      timezone: 'America/Jamaica',
    })).toEqual({
      pattern: {
        type: 'weekly',
        interval: 1,
        daysOfWeek: ['monday', 'friday'],
        firstDayOfWeek: 'monday',
      },
      range: {
        type: 'endDate',
        startDate: '2026-08-03',
        endDate: '2026-08-31',
        recurrenceTimeZone: 'America/Jamaica',
      },
    })
  })

  it('maps counted daily and monthly rules into Graph-native patterns', () => {
    expect(buildMicrosoftGraphRecurrence({
      recurrenceRule: 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=5',
      startTime: '2026-08-03T14:00:00Z',
      timezone: 'America/New_York',
    })).toMatchObject({
      pattern: { type: 'daily', interval: 2 },
      range: { type: 'numbered', startDate: '2026-08-03', numberOfOccurrences: 5 },
    })

    expect(buildMicrosoftGraphRecurrence({
      recurrenceRule: 'FREQ=MONTHLY;INTERVAL=3;COUNT=4',
      startTime: '2026-08-31T14:00:00Z',
      timezone: 'America/New_York',
    })).toMatchObject({ pattern: { type: 'absoluteMonthly', interval: 3, dayOfMonth: 31 } })
  })

  it('uses the intended local date for positive-offset all-day boundaries', () => {
    expect(microsoftCalendarDate('2026-08-04T15:00:00Z', 'Asia/Tokyo')).toBe('2026-08-05')
    expect(microsoftCalendarDate('2026-08-05T15:00:00Z', 'Asia/Tokyo')).toBe('2026-08-06')
  })

  it('maps a yearly rule, with or without an end (EVT-016)', () => {
    expect(buildMicrosoftGraphRecurrence({
      recurrenceRule: 'FREQ=YEARLY',
      startTime: '2026-11-24T05:00:00Z',
      timezone: 'America/Jamaica',
    })).toEqual({
      pattern: { type: 'absoluteYearly', interval: 1, dayOfMonth: 24, month: 11 },
      range: { type: 'noEnd', startDate: '2026-11-24', recurrenceTimeZone: 'America/Jamaica' },
    })
    expect(buildMicrosoftGraphRecurrence({
      recurrenceRule: 'FREQ=YEARLY;COUNT=3',
      startTime: '2026-11-24T05:00:00Z',
      timezone: 'America/Jamaica',
    }).range).toEqual({ type: 'numbered', startDate: '2026-11-24', numberOfOccurrences: 3, recurrenceTimeZone: 'America/Jamaica' })
  })

  it('rejects rules Graph cannot faithfully represent instead of dropping clauses', () => {
    expect(() => buildMicrosoftGraphRecurrence({
      recurrenceRule: 'FREQ=HOURLY;COUNT=2',
      startTime: '2026-08-03T14:00:00Z',
      timezone: 'UTC',
    })).toThrow('MICROSOFT_RECURRENCE_UNSUPPORTED')

    expect(() => buildMicrosoftGraphRecurrence({
      recurrenceRule: 'FREQ=MONTHLY;BYDAY=MO;COUNT=2',
      startTime: '2026-08-03T14:00:00Z',
      timezone: 'UTC',
    })).toThrow('BYDAY is only supported with WEEKLY')

    expect(() => buildMicrosoftGraphRecurrence({
      recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO;BYMONTH=8;COUNT=2',
      startTime: '2026-08-03T14:00:00Z',
      timezone: 'UTC',
    })).toThrow('BYMONTH is not supported')

    expect(() => buildMicrosoftGraphRecurrence({
      recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO;COUNT=2;UNTIL=20260831',
      startTime: '2026-08-03T14:00:00Z',
      timezone: 'UTC',
    })).toThrow('Use COUNT or UNTIL, not both')
  })
})
