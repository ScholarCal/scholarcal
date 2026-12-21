import { describe, expect, it } from 'vitest'
import { dedupeHolidays, hasHolidaySignal, normalizeHolidayTitle, redundantHolidayIds } from './holidayDedup'

describe('normalizeHolidayTitle', () => {
  it('TC-HD-01: strips trailing region parentheticals', () => {
    expect(normalizeHolidayTitle('Independence Day (United States)')).toBe('independence day')
    expect(normalizeHolidayTitle('Memorial Day (US)')).toBe('memorial day')
  })

  it('TC-HD-02: canonicalizes observed/substitute to one "(observed)" key', () => {
    expect(normalizeHolidayTitle('Independence Day (observed)')).toBe(
      'independence day (observed)',
    )
    // "(substitute)" canonicalizes to "(observed)" so cross-provider variants
    // of the same shifted holiday merge…
    expect(normalizeHolidayTitle('Independence Day (substitute)')).toBe(
      'independence day (observed)',
    )
    // …but the observed key stays distinct from the actual-date holiday.
    expect(normalizeHolidayTitle('Independence Day')).toBe('independence day')
  })

  it('TC-HD-03: lowercases and collapses whitespace', () => {
    expect(normalizeHolidayTitle('  Labor   Day ')).toBe('labor day')
  })
})

describe('hasHolidaySignal', () => {
  it('TC-HD-04: detects holiday calendars via calendar id, course name, or title', () => {
    expect(
      hasHolidaySignal({ external_calendar_id: 'en.usa#holiday@group.v.calendar.google.com' }),
    ).toBe(true)
    expect(hasHolidaySignal({ course_name: 'Public Holidays' })).toBe(true)
    expect(hasHolidaySignal({ title: 'Bank Holiday' })).toBe(true)
    // A known federal-holiday NAME is itself a signal, even with an opaque
    // provider GUID and no "holiday" keyword — this is how signal-less
    // Microsoft/iCal holiday rows get recognized and deduped.
    expect(
      hasHolidaySignal({ external_calendar_id: 'AAMkAGY2...GUID', title: 'Independence Day' }),
    ).toBe(true)
    // A non-holiday title with an opaque GUID still has no signal.
    expect(
      hasHolidaySignal({ external_calendar_id: 'AAMkAGY2...GUID', title: 'Team Sync' }),
    ).toBe(false)
  })
})

describe('dedupeHolidays', () => {
  const google = (id: string, title: string, day: string) => ({
    id,
    title,
    start_time: `${day}T00:00:00.000Z`,
    all_day: true,
    course_name: null,
    external_calendar_id: 'en.usa#holiday@group.v.calendar.google.com',
  })
  // Microsoft holiday calendars have opaque GUID ids — no holiday signal
  const microsoft = (id: string, title: string, day: string) => ({
    id,
    title,
    start_time: `${day}T00:00:00.000Z`,
    all_day: true,
    course_name: null,
    external_calendar_id: 'AAMkAGY2NmVhNzM3LTE4YzQ',
  })

  it('TC-HD-05: merges cross-provider title variants ("… (United States)")', () => {
    const events = [
      google('g1', 'Independence Day', '2026-07-04'),
      microsoft('m1', 'Independence Day (United States)', '2026-07-04'),
    ]
    const result = dedupeHolidays(events)
    expect(result.map((e) => e.id)).toEqual(['g1'])
  })

  it('TC-HD-06: merges despite ±1-day timezone skew', () => {
    const events = [
      google('g1', 'Memorial Day', '2026-05-25'),
      microsoft('m1', 'Memorial Day', '2026-05-26'),
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['g1'])
  })

  it('TC-HD-07: "(observed)" on an adjacent day survives as its own holiday', () => {
    const events = [
      google('g1', 'Independence Day', '2026-07-04'),
      google('g2', 'Independence Day (observed)', '2026-07-03'),
      microsoft('m1', 'Independence Day (United States)', '2026-07-04'),
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['g1', 'g2'])
  })

  it('TC-HD-08: same-title all-day events with no holiday anchor are NOT deduped', () => {
    const events = [
      microsoft('m1', 'Move day', '2026-07-10'),
      { ...microsoft('m2', 'Move day', '2026-07-10'), external_calendar_id: 'BBMkOther' },
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['m1', 'm2'])
  })

  it('TC-HD-09: different holidays on the same day are both kept', () => {
    const events = [
      google('g1', 'Juneteenth', '2026-06-19'),
      google('g2', 'Father’s Day', '2026-06-19'),
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['g1', 'g2'])
  })

  it('TC-HD-10: duplicate signal-bearing holidays keep only the first', () => {
    const events = [
      google('g1', 'Labor Day', '2026-09-07'),
      { ...google('g2', 'Labor Day (United States)', '2026-09-07'), external_calendar_id: 'outlook#holidays' },
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['g1'])
  })

  it('TC-HD-11: timed events with course context pass through untouched', () => {
    const events = [
      google('g1', 'Independence Day', '2026-07-04'),
      {
        id: 'e1',
        title: 'Independence Day', // a class discussion titled the same
        start_time: '2026-07-04T15:00:00.000Z',
        all_day: false,
        course_name: 'HIS3402',
        external_calendar_id: 'course_42',
      },
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['g1', 'e1'])
  })

  it('TC-HD-12: context-free timed twins are deduped against a holiday anchor', () => {
    // Canvas ICS feeds import holidays as 1-hour TIMED local events (no
    // DTEND → start+1h) with no course context — the exact duplicate the
    // user sees next to the provider's holiday-calendar copy.
    const events = [
      google('g1', 'Independence Day', '2026-07-04'),
      {
        id: 'ical1',
        title: 'Independence Day',
        start_time: '2026-07-03T04:00:00.000Z', // ±1-day skew
        all_day: false,
        course_name: null,
        course_context_code: null,
        external_calendar_id: null,
      },
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['g1'])
  })

  it('TC-HD-13: context-free timed events with NO matching anchor survive', () => {
    const events = [
      {
        id: 'e1',
        title: 'Independence Day watch party',
        start_time: '2026-07-04T20:00:00.000Z',
        all_day: false,
        course_name: null,
        course_context_code: null,
        external_calendar_id: null,
      },
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['e1'])
  })

  it('TC-HD-14: two signal-less same-day rows of a known holiday dedupe to one', () => {
    // Reproduces the reported bug: duplicate local/iCal "Independence Day"
    // rows with no holiday calendar/course signal. The known-name list makes
    // them anchor-and-dedupe.
    const local = (id: string) => ({
      id,
      title: 'Independence Day',
      start_time: '2026-07-03T12:00:00.000Z',
      all_day: true,
      course_name: null,
      course_context_code: null,
      external_calendar_id: null,
    })
    expect(dedupeHolidays([local('a'), local('b')]).map((e) => e.id)).toEqual(['a'])
  })

  it('TC-HD-16: cross-provider observed/substitute variants on the same day merge', () => {
    // The reported bug: Google "(observed)" + Microsoft "(substitute)" of the
    // same shifted holiday appeared as two events on July 3.
    const events = [
      google('g1', 'Independence Day (observed)', '2026-07-03'),
      microsoft('m1', 'Independence Day (substitute)', '2026-07-03'),
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['g1'])
  })

  it('TC-HD-17: observed day and actual day stay as two separate holidays', () => {
    const events = [
      google('g1', 'Independence Day (observed)', '2026-07-03'),
      google('g2', 'Independence Day', '2026-07-04'),
      microsoft('m1', 'Independence Day (substitute)', '2026-07-03'),
      microsoft('m2', 'Independence Day (United States)', '2026-07-04'),
    ]
    expect(dedupeHolidays(events).map((e) => e.id)).toEqual(['g1', 'g2'])
  })

  it('TC-HD-18: redundantHolidayIds returns exactly the dropped duplicate ids', () => {
    const local = (id: string, title: string, day: string) => ({
      id,
      title,
      start_time: `${day}T12:00:00.000Z`,
      all_day: true,
      course_name: null,
      course_context_code: null,
      external_calendar_id: null,
    })
    const events = [
      local('keep1', 'Independence Day (observed)', '2026-07-03'),
      local('drop1', 'Independence Day (substitute)', '2026-07-03'),
      local('keep2', 'Independence Day', '2026-07-04'),
      local('drop2', 'Independence Day', '2026-07-04'),
      local('unrelated', 'Sprint demo', '2026-07-04'),
    ]
    expect(redundantHolidayIds(events).sort()).toEqual(['drop1', 'drop2'])
  })

  it('TC-HD-15: a plain non-holiday all-day twin pair still survives (no over-dedup)', () => {
    const twin = (id: string) => ({
      id,
      title: 'Sprint demo',
      start_time: '2026-07-10T12:00:00.000Z',
      all_day: true,
      course_name: null,
      course_context_code: null,
      external_calendar_id: null,
    })
    expect(dedupeHolidays([twin('a'), twin('b')]).map((e) => e.id)).toEqual(['a', 'b'])
  })
})
