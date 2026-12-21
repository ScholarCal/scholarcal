import { describe, expect, it } from 'vitest'
import { materializeRecurringSchedule } from './materializeRecurringSchedule'

const EVENT = {
  title: 'CEN 4010',
  day_of_week: 'Monday',
  start_time: '09:00',
  end_time: '10:00',
  location: null,
  notes: null,
}

const BASE = {
  userId: 'user-1',
  parsedEvents: [EVENT],
  durationWeeks: 16,
  startDate: '2026-08-24',
  timezone: 'America/Jamaica',
  sourceTag: 'ethan-classes',
  uploadBatchId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
}

describe('materializeRecurringSchedule', () => {
  it('creates exactly one occurrence per requested week', () => {
    const rows = materializeRecurringSchedule({
      ...BASE,
      destination: { sharedCalendarId: null },
    })

    expect(rows).toHaveLength(16)
    expect(rows[0].start_time).toBe('2026-08-24T14:00:00.000Z')
    expect(rows[15].start_time).toBe('2026-12-07T14:00:00.000Z')
  })

  it('writes every row to exactly the selected shared calendar', () => {
    const rows = materializeRecurringSchedule({
      ...BASE,
      durationWeeks: 2,
      destination: { sharedCalendarId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    })

    expect(rows).toHaveLength(2)
    expect(rows.every((row) => row.shared_calendar_id === 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')).toBe(true)
    expect(rows.every((row) => row.tags.includes('schedule-upload:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'))).toBe(true)
  })

  it('keeps calendar dates stable across server timezones and handles overnight blocks', () => {
    const rows = materializeRecurringSchedule({
      ...BASE,
      parsedEvents: [{ ...EVENT, start_time: '23:00', end_time: '01:00' }],
      durationWeeks: 1,
      destination: { sharedCalendarId: null },
    })

    expect(rows[0].start_time).toBe('2026-08-25T04:00:00.000Z')
    expect(rows[0].end_time).toBe('2026-08-25T06:00:00.000Z')
  })
})
