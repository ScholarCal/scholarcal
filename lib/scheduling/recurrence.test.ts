import { describe, expect, it } from 'vitest'
import {
  expandCoreRecurrence, expandRecurrenceFromInstants, isOpenEndedRecurrence, parseCoreRRule, projectOpenEndedSeries,
} from './recurrence'

describe('core recurrence', () => {
  it('expands the report Monday/Friday August series to nine occurrences', () => {
    const occurrences = expandCoreRecurrence({
      firstDate: '2026-08-03',
      startTime: '21:00',
      endTime: '23:00',
      timezone: 'America/Jamaica',
      allDay: false,
      recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO,FR;UNTIL=20260831',
    })
    expect(occurrences.map((occurrence) => occurrence.date)).toEqual([
      '2026-08-03', '2026-08-07', '2026-08-10', '2026-08-14', '2026-08-17',
      '2026-08-21', '2026-08-24', '2026-08-28', '2026-08-31',
    ])
    expect(new Date(occurrences[0].end_time).getTime() - new Date(occurrences[0].start_time).getTime())
      .toBe(2 * 60 * 60 * 1000)
  })

  it('uses exclusive next-midnight ends for all-day series', () => {
    const [birthday] = expandCoreRecurrence({
      firstDate: '2026-07-30', startTime: '00:00', endTime: '00:00',
      timezone: 'America/Jamaica', allDay: true,
      recurrenceRule: 'FREQ=DAILY;COUNT=1',
    })
    expect(new Date(birthday.end_time).getTime() - new Date(birthday.start_time).getTime()).toBe(86_400_000)
  })

  it('keeps a weekly series whose start time the clocks skip on one date, moving that one forward', () => {
    // New York: the clocks go from 2am to 3am on Sunday 8 Mar 2026.
    const occurrences = expandCoreRecurrence({
      firstDate: '2026-03-01', startTime: '02:30', endTime: '03:30',
      timezone: 'America/New_York', allDay: false, recurrenceRule: 'FREQ=WEEKLY;COUNT=3',
    })
    expect(occurrences.map(({ date, start_time, end_time }) => ({ date, start_time, end_time }))).toEqual([
      { date: '2026-03-01', start_time: '2026-03-01T07:30:00.000Z', end_time: '2026-03-01T08:30:00.000Z' },
      // 3:30-4:30am daylight time: still an hour long.
      { date: '2026-03-08', start_time: '2026-03-08T07:30:00.000Z', end_time: '2026-03-08T08:30:00.000Z' },
      { date: '2026-03-15', start_time: '2026-03-15T06:30:00.000Z', end_time: '2026-03-15T07:30:00.000Z' },
    ])
  })

  it('requires bounded core recurrence rules', () => {
    expect(() => parseCoreRRule('FREQ=WEEKLY;BYDAY=MO,FR')).toThrow('COUNT or UNTIL')
    expect(() => parseCoreRRule('FREQ=MONTHLY')).toThrow('COUNT or UNTIL')
    expect(() => parseCoreRRule('FREQ=HOURLY;COUNT=2')).toThrow('DAILY, WEEKLY, MONTHLY, or YEARLY')
  })
})

// EVT-016: yearly recurrence, with no end unless the person gives one.
describe('yearly recurrence (EVT-016)', () => {
  const birthday = {
    firstDate: '2026-11-24', startTime: '00:00', endTime: '00:00',
    timezone: 'America/Jamaica', allDay: true,
  }

  it('accepts "every year" with no end, which the other frequencies may not leave out', () => {
    expect(parseCoreRRule('FREQ=YEARLY')).toMatchObject({ frequency: 'YEARLY', interval: 1, count: null, until: null })
    expect(isOpenEndedRecurrence('FREQ=YEARLY')).toBe(true)
    expect(isOpenEndedRecurrence('FREQ=YEARLY;COUNT=3')).toBe(false)
    expect(isOpenEndedRecurrence('FREQ=WEEKLY')).toBe(false)
    expect(isOpenEndedRecurrence(null)).toBe(false)
  })

  it('stores only the first occurrence of a series with no end', () => {
    const occurrences = expandCoreRecurrence({ ...birthday, recurrenceRule: 'FREQ=YEARLY' })
    expect(occurrences.map((occurrence) => occurrence.date)).toEqual(['2026-11-24'])
  })

  it('stores exactly the years asked for when a number of years is given', () => {
    const three = expandCoreRecurrence({ ...birthday, recurrenceRule: 'FREQ=YEARLY;COUNT=3' })
    expect(three.map((occurrence) => occurrence.date)).toEqual(['2026-11-24', '2027-11-24', '2028-11-24'])
    const twenty = expandCoreRecurrence({ ...birthday, recurrenceRule: 'FREQ=YEARLY;COUNT=20' })
    expect(twenty).toHaveLength(20)
    expect(twenty.at(-1)?.date).toBe('2045-11-24')
  })

  it('honours an interval and an end date', () => {
    const occurrences = expandCoreRecurrence({ ...birthday, recurrenceRule: 'FREQ=YEARLY;INTERVAL=2;UNTIL=20311231' })
    expect(occurrences.map((occurrence) => occurrence.date)).toEqual(['2026-11-24', '2028-11-24', '2030-11-24'])
  })

  it('shows a series with no end in any later year, however far ahead', () => {
    const root = {
      start: '2026-11-24T05:00:00.000Z', end: '2026-11-25T05:00:00.000Z', // all day in Jamaica (UTC-5)
      allDay: true, timezone: 'America/Jamaica', recurrenceRule: 'FREQ=YEARLY',
    }
    expect(projectOpenEndedSeries({ ...root, windowStart: '2027-11-01T05:00:00.000Z', windowEnd: '2027-12-01T05:00:00.000Z' }))
      .toEqual([{ date: '2027-11-24', start_time: '2027-11-24T05:00:00.000Z', end_time: '2027-11-25T05:00:00.000Z' }])
    expect(projectOpenEndedSeries({ ...root, windowStart: '2071-11-01T05:00:00.000Z', windowEnd: '2071-12-01T05:00:00.000Z' }))
      .toHaveLength(1)
    // A month with no occurrence, and the first year (already a stored row), add nothing.
    expect(projectOpenEndedSeries({ ...root, windowStart: '2027-10-01T05:00:00.000Z', windowEnd: '2027-11-01T05:00:00.000Z' })).toEqual([])
    expect(projectOpenEndedSeries({ ...root, windowStart: '2026-11-01T05:00:00.000Z', windowEnd: '2026-12-01T05:00:00.000Z' })).toEqual([])
    // Before the series began.
    expect(projectOpenEndedSeries({ ...root, windowStart: '2025-11-01T05:00:00.000Z', windowEnd: '2025-12-01T05:00:00.000Z' })).toEqual([])
  })

  it('keeps a timed yearly event at the same local time across a daylight-saving change', () => {
    const occurrences = projectOpenEndedSeries({
      start: '2026-07-04T22:00:00.000Z', end: '2026-07-04T23:30:00.000Z', // 6pm New York (EDT)
      allDay: false, timezone: 'America/New_York', recurrenceRule: 'FREQ=YEARLY',
      windowStart: '2027-01-01T00:00:00.000Z', windowEnd: '2029-01-01T00:00:00.000Z',
    })
    expect(occurrences).toEqual([
      { date: '2027-07-04', start_time: '2027-07-04T22:00:00.000Z', end_time: '2027-07-04T23:30:00.000Z' },
      { date: '2028-07-04', start_time: '2028-07-04T22:00:00.000Z', end_time: '2028-07-04T23:30:00.000Z' },
    ])
  })

  it('places a later year on the morning the clocks go forward at the clock time it is set for', () => {
    // New York: 8 Mar 2025 is an ordinary Saturday, 8 Mar 2026 the day the clocks go forward at 2am.
    const at = (start: string, end: string) => projectOpenEndedSeries({
      start, end, allDay: false, timezone: 'America/New_York', recurrenceRule: 'FREQ=YEARLY',
      windowStart: '2026-03-08T00:00:00.000Z', windowEnd: '2026-03-09T00:00:00.000Z',
    })
    // 6:30am, after the change: daylight time, not the standard time of 6:30 UTC.
    expect(at('2025-03-08T11:30:00.000Z', '2025-03-08T12:30:00.000Z')).toEqual([
      { date: '2026-03-08', start_time: '2026-03-08T10:30:00.000Z', end_time: '2026-03-08T11:30:00.000Z' },
    ])
    // 2:30am does not exist that day, so it moves forward by the hour skipped (3:30am).
    expect(at('2025-03-08T07:30:00.000Z', '2025-03-08T08:00:00.000Z')).toEqual([
      { date: '2026-03-08', start_time: '2026-03-08T07:30:00.000Z', end_time: '2026-03-08T08:00:00.000Z' },
    ])
  })

  it('takes the first of the two when a later year falls in the hour the clocks repeat', () => {
    // New York: the clocks go back at 2am on 1 Nov 2026, so 1:30am happens twice.
    expect(projectOpenEndedSeries({
      start: '2025-11-01T05:30:00.000Z', end: '2025-11-01T06:00:00.000Z', // 1:30am EDT
      allDay: false, timezone: 'America/New_York', recurrenceRule: 'FREQ=YEARLY',
      windowStart: '2026-11-01T00:00:00.000Z', windowEnd: '2026-11-02T00:00:00.000Z',
    })).toEqual([
      { date: '2026-11-01', start_time: '2026-11-01T05:30:00.000Z', end_time: '2026-11-01T06:00:00.000Z' },
    ])
  })

  it('keeps every day of a multi-day all-day event in later years', () => {
    // A reunion from 8 to 10 August: stored as local midnight on the 8th to local midnight on the 11th.
    expect(projectOpenEndedSeries({
      start: '2026-08-08T05:00:00.000Z', end: '2026-08-11T05:00:00.000Z', allDay: true,
      timezone: 'America/Jamaica', recurrenceRule: 'FREQ=YEARLY',
      windowStart: '2027-08-01T05:00:00.000Z', windowEnd: '2027-09-01T05:00:00.000Z',
    })).toEqual([{ date: '2027-08-08', start_time: '2027-08-08T05:00:00.000Z', end_time: '2027-08-11T05:00:00.000Z' }])
  })

  it('projects nothing for a series that has an end, because all of it is stored', () => {
    expect(projectOpenEndedSeries({
      start: '2026-11-24T05:00:00.000Z', end: '2026-11-25T05:00:00.000Z', allDay: true,
      timezone: 'America/Jamaica', recurrenceRule: 'FREQ=YEARLY;COUNT=3',
      windowStart: '2027-11-01T05:00:00.000Z', windowEnd: '2027-12-01T05:00:00.000Z',
    })).toEqual([])
  })
})

describe('expandRecurrenceFromInstants', () => {
  it('keeps the local wall-clock start across a DST change and preserves duration', () => {
    // 7pm New York on Tue 2026-10-27 (EDT) then weekly into EST.
    const occurrences = expandRecurrenceFromInstants({
      start: '2026-10-27T23:00:00.000Z',
      end: '2026-10-28T01:00:00.000Z',
      timezone: 'America/New_York',
      recurrenceRule: 'FREQ=WEEKLY;COUNT=3',
    })
    expect(occurrences).toEqual([
      { start_time: '2026-10-27T23:00:00.000Z', end_time: '2026-10-28T01:00:00.000Z' },
      { start_time: '2026-11-04T00:00:00.000Z', end_time: '2026-11-04T02:00:00.000Z' },
      { start_time: '2026-11-11T00:00:00.000Z', end_time: '2026-11-11T02:00:00.000Z' },
    ])
  })

  it('keeps the exact first instant when it is the second time a clock time is shown that day', () => {
    // Berlin: the clocks go back from 3am to 2am on 25 Oct 2026; 01:30 UTC is the second 2:30am.
    const occurrences = expandRecurrenceFromInstants({
      start: '2026-10-25T01:30:00.000Z',
      end: '2026-10-25T02:30:00.000Z',
      timezone: 'Europe/Berlin',
      recurrenceRule: 'FREQ=YEARLY;COUNT=2',
    })
    expect(occurrences).toEqual([
      { start_time: '2026-10-25T01:30:00.000Z', end_time: '2026-10-25T02:30:00.000Z' },
      { start_time: '2027-10-25T00:30:00.000Z', end_time: '2027-10-25T01:30:00.000Z' }, // 2:30am summer time
    ])
  })

  it('allows a series that crosses local midnight', () => {
    const occurrences = expandRecurrenceFromInstants({
      start: '2026-12-01T04:00:00.000Z', // 23:00 New York
      end: '2026-12-01T06:00:00.000Z', // 01:00 next day
      timezone: 'America/New_York',
      recurrenceRule: 'FREQ=DAILY;COUNT=2',
    })
    expect(occurrences).toHaveLength(2)
    expect(occurrences[1]).toEqual({ start_time: '2026-12-02T04:00:00.000Z', end_time: '2026-12-02T06:00:00.000Z' })
  })

  it('rejects an unbounded rule', () => {
    expect(() => expandRecurrenceFromInstants({
      start: '2026-12-01T15:00:00.000Z',
      end: '2026-12-01T16:00:00.000Z',
      timezone: 'UTC',
      recurrenceRule: 'FREQ=WEEKLY',
    })).toThrow(/COUNT or UNTIL/)
  })

  it('preserves the anchor seconds and milliseconds on every occurrence', () => {
    expect(expandRecurrenceFromInstants({
      start: '2026-12-01T15:00:30.500Z',
      end: '2026-12-01T16:00:30.500Z',
      timezone: 'UTC',
      recurrenceRule: 'FREQ=DAILY;COUNT=2',
    })).toEqual([
      { start_time: '2026-12-01T15:00:30.500Z', end_time: '2026-12-01T16:00:30.500Z' },
      { start_time: '2026-12-02T15:00:30.500Z', end_time: '2026-12-02T16:00:30.500Z' },
    ])
    // Non-UTC zone, across the March DST change: wall clock 10:15:45.123 kept.
    const ny = expandRecurrenceFromInstants({
      start: '2027-03-13T15:15:45.123Z', // Sat 10:15:45.123 EST
      end: '2027-03-13T15:45:45.123Z',
      timezone: 'America/New_York',
      recurrenceRule: 'FREQ=DAILY;COUNT=2',
    })
    expect(ny[0]).toEqual({ start_time: '2027-03-13T15:15:45.123Z', end_time: '2027-03-13T15:45:45.123Z' })
    expect(ny[1]).toEqual({ start_time: '2027-03-14T14:15:45.123Z', end_time: '2027-03-14T14:45:45.123Z' })
  })
})
