import { describe, expect, it } from 'vitest'
import {
  MAX_CONFLICT_ALTERNATIVE_SEARCH_DAYS,
  findConflictAlternative,
} from './conflictAlternatives'

describe('testing report conflict alternatives', () => {
  it('REPORT-SCHEDULE-ALT-01: preserves requested duration and always returns end after start', () => {
    const result = findConflictAlternative(
      new Date('2026-08-03T21:00:00.000Z'),
      new Date('2026-08-03T23:00:00.000Z'),
      [{ start_time: '2026-08-03T20:30:00.000Z', end_time: '2026-08-04T00:00:00.000Z' }],
      { timezone: 'UTC' },
    )

    expect(result).not.toBeNull()
    const suggestedStart = new Date(result!.start).getTime()
    const suggestedEnd = new Date(result!.end).getTime()
    expect(suggestedEnd).toBeGreaterThan(suggestedStart)
    expect(suggestedEnd - suggestedStart).toBe(2 * 60 * 60 * 1000)
  })

  it('REPORT-SCHEDULE-ALT-02: rechecks the candidate against later local conflicts', () => {
    const result = findConflictAlternative(
      new Date('2026-08-03T21:00:00.000Z'),
      new Date('2026-08-03T23:00:00.000Z'),
      [
        { start_time: '2026-08-03T20:30:00.000Z', end_time: '2026-08-03T22:00:00.000Z' },
        // A naive "after the first conflict" suggestion (22:00–00:00) still
        // collides with this event, so the answer must move again.
        { start_time: '2026-08-03T23:30:00.000Z', end_time: '2026-08-04T00:30:00.000Z' },
      ],
      { timezone: 'UTC' },
    )

    expect(result?.start).toBe('2026-08-04T00:30:00.000Z')
    expect(result?.end).toBe('2026-08-04T02:30:00.000Z')
  })

  it('REPORT-SCHEDULE-ALT-03: labels both dates when an alternative crosses midnight', () => {
    const result = findConflictAlternative(
      new Date('2026-08-03T21:00:00.000Z'),
      new Date('2026-08-03T23:00:00.000Z'),
      [{ start_time: '2026-08-03T20:00:00.000Z', end_time: '2026-08-03T23:30:00.000Z' }],
      { timezone: 'UTC' },
    )

    expect(result?.start).toBe('2026-08-03T23:30:00.000Z')
    expect(result?.end).toBe('2026-08-04T01:30:00.000Z')
    expect(result?.display).toContain('Aug 3')
    expect(result?.display).toContain('Aug 4')
  })

  it('REPORT-SCHEDULE-ALT-04: returns no suggestion beyond the bounded horizon', () => {
    const start = new Date('2026-08-03T09:00:00.000Z')
    const end = new Date('2026-08-03T10:00:00.000Z')
    const busyThroughMaximum = new Date(
      start.getTime() + MAX_CONFLICT_ALTERNATIVE_SEARCH_DAYS * 24 * 60 * 60 * 1000,
    )

    const result = findConflictAlternative(
      start,
      end,
      [{ start_time: start.toISOString(), end_time: busyThroughMaximum.toISOString() }],
      // Values beyond the safety maximum are clamped.
      { timezone: 'UTC', maxSearchDays: 365 },
    )

    expect(result).toBeNull()
  })

  it.each([
    ['zero duration', '2026-08-03T09:00:00.000Z', '2026-08-03T09:00:00.000Z'],
    ['reversed interval', '2026-08-03T10:00:00.000Z', '2026-08-03T09:00:00.000Z'],
  ])('REPORT-SCHEDULE-ALT-05: rejects a %s request', (_name, start, end) => {
    expect(findConflictAlternative(new Date(start), new Date(end), [], { timezone: 'UTC' })).toBeNull()
  })
})
