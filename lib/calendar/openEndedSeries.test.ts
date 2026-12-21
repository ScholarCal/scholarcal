import { describe, expect, it } from 'vitest'
import { openEndedSeriesRoots, projectOpenEndedSeriesRows, rebaseOccurrenceEditOntoSeries } from './openEndedSeries'
import { parseSeriesOccurrenceId, storedEventId } from './seriesOccurrenceId'

// EVT-016: a yearly event with no end shows in every later year from one stored row.
describe('open-ended series in the calendar feed (EVT-016)', () => {
  const momsBirthday = {
    id: 'root-1',
    title: "Mom's birthday",
    start_time: '2026-11-24T05:00:00.000Z',
    end_time: '2026-11-25T05:00:00.000Z',
    all_day: true,
    recurrence_rule: 'FREQ=YEARLY',
  }
  const threeYears = { ...momsBirthday, id: 'root-2', recurrence_rule: 'FREQ=YEARLY;COUNT=3' }
  const oneOff = { ...momsBirthday, id: 'single', recurrence_rule: null }
  const november = (year: number) => ({
    windowStart: `${year}-11-01T05:00:00.000Z`,
    windowEnd: `${year}-12-01T05:00:00.000Z`,
    timezone: 'America/Jamaica',
  })

  it('treats only rules with no end as open-ended', () => {
    expect(openEndedSeriesRoots([momsBirthday, threeYears, oneOff]).map((row) => row.id)).toEqual(['root-1'])
  })

  it('adds the occurrence for the year being viewed, pointing back to its stored event', () => {
    const rows = projectOpenEndedSeriesRows({ roots: [momsBirthday, threeYears, oneOff], ...november(2031) })
    expect(rows).toEqual([{
      ...momsBirthday,
      id: 'root-1:2031-11-24',
      start_time: '2031-11-24T05:00:00.000Z',
      end_time: '2031-11-25T05:00:00.000Z',
      series_root_id: 'root-1',
    }])
  })

  it('adds nothing in the first year, where the stored event is already shown', () => {
    expect(projectOpenEndedSeriesRows({ roots: [momsBirthday], ...november(2026) })).toEqual([])
  })

  it('gives an occurrence the same id whichever dates are being viewed, so months cached apart do not collide', () => {
    const month = projectOpenEndedSeriesRows({ roots: [momsBirthday], ...november(2027) })
    const years = projectOpenEndedSeriesRows({
      roots: [momsBirthday],
      windowStart: '2026-01-01T05:00:00.000Z',
      windowEnd: '2029-01-01T05:00:00.000Z',
      timezone: 'America/Jamaica',
    })
    expect(month.map((row) => row.id)).toEqual(['root-1:2027-11-24'])
    expect(years.map((row) => row.id)).toEqual(['root-1:2027-11-24', 'root-1:2028-11-24'])
    expect(years.every((row) => row.id !== 'root-1' && row.series_root_id === 'root-1')).toBe(true)
  })

  it('reads an occurrence id back to its stored event, and leaves other ids alone', () => {
    expect(parseSeriesOccurrenceId('root-1:2027-11-24')).toEqual({ rootId: 'root-1', date: '2027-11-24' })
    expect(storedEventId('root-1:2027-11-24')).toBe('root-1')
    expect(storedEventId('root-1')).toBe('root-1')
    expect(parseSeriesOccurrenceId('birthday:contact:9:2027')).toBeNull()
    expect(parseSeriesOccurrenceId(undefined)).toBeNull()
  })

  it('keeps the series in its first year when a later year is only renamed', () => {
    // The editor sends the 2027 dates back untouched along with the new title.
    expect(rebaseOccurrenceEditOntoSeries({
      root: momsBirthday,
      occurrenceDate: '2027-11-24',
      timezone: 'America/Jamaica',
      submitted: { start_time: '2027-11-24T05:00:00.000Z', end_time: '2027-11-25T05:00:00.000Z' },
    })).toEqual({ start_time: momsBirthday.start_time, end_time: momsBirthday.end_time })
  })

  it('moves the whole series by the amount a later year was moved', () => {
    expect(rebaseOccurrenceEditOntoSeries({
      root: momsBirthday,
      occurrenceDate: '2027-11-24',
      timezone: 'America/Jamaica',
      submitted: { start_time: '2027-11-25T05:00:00.000Z', end_time: '2027-11-26T05:00:00.000Z' },
    })).toEqual({ start_time: '2026-11-25T05:00:00.000Z', end_time: '2026-11-26T05:00:00.000Z' })
  })

  it('moves an all-day series by whole local days when the clocks change differently in the two years', () => {
    // New York: 1 Nov 2026 is the 25-hour day the clocks go back; 1 Nov 2027 is an ordinary day.
    const root = {
      id: 'ny', all_day: true, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2026-11-01T04:00:00.000Z', end_time: '2026-11-02T05:00:00.000Z',
    }
    expect(rebaseOccurrenceEditOntoSeries({
      root,
      occurrenceDate: '2027-11-01',
      timezone: 'America/New_York',
      // The 2027 occurrence moved from 1 Nov to 2 Nov.
      submitted: { start_time: '2027-11-02T04:00:00.000Z', end_time: '2027-11-03T04:00:00.000Z' },
    })).toEqual({ start_time: '2026-11-02T05:00:00.000Z', end_time: '2026-11-03T05:00:00.000Z' })
  })

  it('keeps stored times exactly when a later year is renamed, even if they are not on midnight', () => {
    const root = {
      id: 'odd', all_day: true, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2026-11-24T09:00:00.000Z', end_time: '2026-11-24T10:00:00.000Z',
    }
    expect(rebaseOccurrenceEditOntoSeries({
      root,
      occurrenceDate: '2027-11-24',
      timezone: 'UTC',
      // The feed shows it as the whole day; the editor sends that back untouched.
      submitted: { start_time: '2027-11-24T00:00:00.000Z', end_time: '2027-11-25T00:00:00.000Z' },
    })).toEqual({ start_time: root.start_time, end_time: root.end_time })
  })

  it('applies the chosen hours when an all-day later year is made a timed event', () => {
    const root = {
      id: 'utc', all_day: true, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2026-11-24T00:00:00.000Z', end_time: '2026-11-25T00:00:00.000Z',
    }
    expect(rebaseOccurrenceEditOntoSeries({
      root,
      occurrenceDate: '2027-11-24',
      timezone: 'UTC',
      allDayAfterEdit: false,
      submitted: { start_time: '2027-11-24T09:00:00.000Z', end_time: '2027-11-24T10:00:00.000Z' },
    })).toEqual({ start_time: '2026-11-24T09:00:00.000Z', end_time: '2026-11-24T10:00:00.000Z' })
  })

  it('keeps the clock time when a timed later year is moved across a clock change only one year has', () => {
    // New York: the clocks go forward on 8 Mar 2026 but on 14 Mar 2027.
    const root = {
      id: 'ny-timed', all_day: false, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2026-03-01T15:00:00.000Z', end_time: '2026-03-01T16:00:00.000Z',
    }
    expect(rebaseOccurrenceEditOntoSeries({
      root,
      occurrenceDate: '2027-03-01',
      timezone: 'America/New_York',
      // The 2027 occurrence moved from 10-11am on 1 Mar to 10-11am on 10 Mar.
      submitted: { start_time: '2027-03-10T15:00:00.000Z', end_time: '2027-03-10T16:00:00.000Z' },
    })).toEqual({ start_time: '2026-03-10T14:00:00.000Z', end_time: '2026-03-10T15:00:00.000Z' })
  })

  it('saves a timed later year moved onto the first year\'s clock-change morning', () => {
    // New York: 8 Mar 2026 is the day the clocks go forward; 8 and 10 Mar 2027 are before 2027's change.
    const root = {
      id: 'ny-early', all_day: false, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2026-03-10T10:30:00.000Z', end_time: '2026-03-10T11:30:00.000Z', // 6:30-7:30am EDT
    }
    expect(rebaseOccurrenceEditOntoSeries({
      root,
      occurrenceDate: '2027-03-10',
      timezone: 'America/New_York',
      // The 2027 occurrence moved from 6:30-7:30am on 10 Mar to the same hours on 8 Mar.
      submitted: { start_time: '2027-03-08T11:30:00.000Z', end_time: '2027-03-08T12:30:00.000Z' },
    })).toEqual({ start_time: '2026-03-08T10:30:00.000Z', end_time: '2026-03-08T11:30:00.000Z' })
  })

  it('keeps the chosen length when the first year has a clock change inside the moved event', () => {
    // London: the clocks go back at 2am on 25 Oct 2026, but not until 31 Oct in 2027.
    const timezone = 'Europe/London'
    const root = {
      id: 'ldn', all_day: false, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2026-10-23T23:30:00.000Z', end_time: '2026-10-24T01:30:00.000Z', // 12:30-2:30am BST on 24 Oct
    }
    // The 2027 occurrence moved from 12:30-2:30am on 24 Oct to the same hours on 25 Oct.
    const submitted = { start_time: '2027-10-24T23:30:00.000Z', end_time: '2027-10-25T01:30:00.000Z' }
    const saved = rebaseOccurrenceEditOntoSeries({ root, occurrenceDate: '2027-10-24', timezone, submitted })
    expect(saved).toEqual({ start_time: '2026-10-24T23:30:00.000Z', end_time: '2026-10-25T01:30:00.000Z' })
    // Seen again in 2027, the edited occurrence is exactly what was saved.
    const shown = projectOpenEndedSeriesRows({
      roots: [{ ...root, ...saved }], windowStart: '2027-10-24T00:00:00.000Z', windowEnd: '2027-10-26T00:00:00.000Z', timezone,
    })
    expect(shown.map(({ start_time, end_time }) => ({ start_time, end_time }))).toEqual([submitted])
  })

  it('keeps every chosen day when a timed later year is made all-day across a clock change only it has', () => {
    // New York: the clocks go forward on 8 Mar 2026 but on 10 Mar in 2024.
    const timezone = 'America/New_York'
    const root = {
      id: 'ny-to-all-day', all_day: false, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2024-03-08T15:00:00.000Z', end_time: '2024-03-08T16:00:00.000Z', // 10-11am EST
    }
    // The 2026 occurrence made all-day on 8 and 9 Mar (a 47-hour span that year).
    const saved = rebaseOccurrenceEditOntoSeries({
      root, occurrenceDate: '2026-03-08', timezone, allDayAfterEdit: true,
      submitted: { start_time: '2026-03-08T05:00:00.000Z', end_time: '2026-03-10T04:00:00.000Z' },
    })
    expect(saved).toEqual({ start_time: '2024-03-08T05:00:00.000Z', end_time: '2024-03-10T05:00:00.000Z' })
    const shown = projectOpenEndedSeriesRows({
      roots: [{ ...root, ...saved, all_day: true }], windowStart: '2026-03-07T00:00:00.000Z', windowEnd: '2026-03-11T00:00:00.000Z', timezone,
    })
    expect(shown.map(({ start_time, end_time }) => ({ start_time, end_time })))
      .toEqual([{ start_time: '2026-03-08T05:00:00.000Z', end_time: '2026-03-10T04:00:00.000Z' }])
  })

  it('keeps every chosen day when a later year that crosses a clock change is made all-day', () => {
    // New York: 1:30-3:30am on 8 Mar 2022 (no change that day) shows as 1:30-4:30am on 8 Mar 2026.
    const timezone = 'America/New_York'
    const root = {
      id: 'ny-crossing', all_day: false, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2022-03-08T06:30:00.000Z', end_time: '2022-03-08T08:30:00.000Z',
    }
    // The 2026 occurrence made all-day on 9 and 10 Mar.
    const saved = rebaseOccurrenceEditOntoSeries({
      root, occurrenceDate: '2026-03-08', timezone, allDayAfterEdit: true,
      submitted: { start_time: '2026-03-09T04:00:00.000Z', end_time: '2026-03-11T04:00:00.000Z' },
    })
    expect(saved).toEqual({ start_time: '2022-03-09T05:00:00.000Z', end_time: '2022-03-11T05:00:00.000Z' })
    const shown = projectOpenEndedSeriesRows({
      roots: [{ ...root, ...saved, all_day: true }], windowStart: '2026-03-08T00:00:00.000Z', windowEnd: '2026-03-12T00:00:00.000Z', timezone,
    })
    expect(shown.map(({ start_time, end_time }) => ({ start_time, end_time })))
      .toEqual([{ start_time: '2026-03-09T04:00:00.000Z', end_time: '2026-03-11T04:00:00.000Z' }])
  })

  it('makes a later year all-day on every day its times touch, as the mobile editor sends them', () => {
    // New York: 10-11am on 24 Nov 2026, every year.
    const timezone = 'America/New_York'
    const root = {
      id: 'ny-same-day', all_day: false, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2026-11-24T15:00:00.000Z', end_time: '2026-11-24T16:00:00.000Z',
    }
    // The mobile editor ticks All-day and sends the times it showed.
    const sameDay = rebaseOccurrenceEditOntoSeries({
      root, occurrenceDate: '2027-11-24', timezone, allDayAfterEdit: true,
      submitted: { start_time: '2027-11-24T15:00:00.000Z', end_time: '2027-11-24T16:00:00.000Z' },
    })
    expect(sameDay).toEqual({ start_time: '2026-11-24T05:00:00.000Z', end_time: '2026-11-25T05:00:00.000Z' })
    const shown = projectOpenEndedSeriesRows({
      roots: [{ ...root, ...sameDay, all_day: true }], windowStart: '2027-11-23T00:00:00.000Z', windowEnd: '2027-11-27T00:00:00.000Z', timezone,
    })
    expect(shown.map(({ start_time, end_time }) => ({ start_time, end_time })))
      .toEqual([{ start_time: '2027-11-24T05:00:00.000Z', end_time: '2027-11-25T05:00:00.000Z' }])
    // Ending partway through the next day covers that day too.
    expect(rebaseOccurrenceEditOntoSeries({
      root, occurrenceDate: '2027-11-24', timezone, allDayAfterEdit: true,
      submitted: { start_time: '2027-11-24T15:00:00.000Z', end_time: '2027-11-25T16:00:00.000Z' },
    })).toEqual({ start_time: '2026-11-24T05:00:00.000Z', end_time: '2026-11-26T05:00:00.000Z' })
    // An end before the start is still not a range, so the save is refused.
    const backwards = rebaseOccurrenceEditOntoSeries({
      root, occurrenceDate: '2027-11-24', timezone, allDayAfterEdit: true,
      submitted: { start_time: '2027-11-24T16:00:00.000Z', end_time: '2027-11-24T15:00:00.000Z' },
    })
    expect(Date.parse(backwards.end_time as string)).toBeLessThanOrEqual(Date.parse(backwards.start_time as string))
  })

  it('sends no times when the edit had none, and never moves the series for a date it cannot match', () => {
    expect(rebaseOccurrenceEditOntoSeries({
      root: momsBirthday, occurrenceDate: '2027-11-24', timezone: 'America/Jamaica', submitted: {},
    })).toEqual({})
    expect(rebaseOccurrenceEditOntoSeries({
      root: momsBirthday,
      occurrenceDate: '2027-06-01',
      timezone: 'America/Jamaica',
      submitted: { start_time: '2027-06-01T05:00:00.000Z', end_time: '2027-06-02T05:00:00.000Z' },
    })).toEqual({ start_time: momsBirthday.start_time, end_time: momsBirthday.end_time })
  })

  it('skips a series whose saved rule cannot be read instead of failing the calendar', () => {
    const broken = { ...momsBirthday, id: 'broken', recurrence_rule: 'FREQ=YEARLY;INTERVAL=0' }
    const rows = projectOpenEndedSeriesRows({ roots: [broken, momsBirthday], ...november(2027) })
    expect(rows.map((row) => row.series_root_id)).toEqual(['root-1'])
  })
})
