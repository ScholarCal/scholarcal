import { describe, expect, it } from 'vitest'
import { resolveEventLocalReminder, resolveLocalWallTime } from './localTime'

describe('local-time reminders', () => {
  it('TC-REM-LOCAL-01: resolves 09:00 on an all-day event date in the user timezone', () => {
    const result = resolveEventLocalReminder({
      eventStart: new Date('2026-07-23T05:00:00.000Z'),
      localTime: '09:00',
      dayRelation: 'event_day',
      timeZone: 'America/Jamaica',
    })
    expect(result.toISOString()).toBe('2026-07-23T14:00:00.000Z')
  })

  it('TC-REM-LOCAL-02: resolves the previous local day without UTC-date drift', () => {
    const result = resolveEventLocalReminder({
      eventStart: new Date('2026-07-23T05:00:00.000Z'),
      localTime: '09:00',
      dayRelation: 'day_before',
      timeZone: 'America/Jamaica',
    })
    expect(result.toISOString()).toBe('2026-07-22T14:00:00.000Z')
  })

  it('TC-REM-LOCAL-03: chooses the earlier instant for a repeated DST wall time', () => {
    const result = resolveLocalWallTime({
      date: { year: 2026, month: 11, day: 1 },
      localTime: '01:30',
      timeZone: 'America/New_York',
    })
    expect(result.toISOString()).toBe('2026-11-01T05:30:00.000Z')
  })

  it('TC-REM-LOCAL-04: rolls a nonexistent DST wall time forward', () => {
    const result = resolveLocalWallTime({
      date: { year: 2026, month: 3, day: 8 },
      localTime: '02:30',
      timeZone: 'America/New_York',
    })
    expect(result.toISOString()).toBe('2026-03-08T07:00:00.000Z')
  })
})
