import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SCHEDULING_PREFERENCES,
  bufferMinutesFromRules,
  resolveSchedulingPreferences,
} from './schedulingPreferences'

describe('resolveSchedulingPreferences', () => {
  it('falls back to defaults for a settings row that predates the migration', () => {
    expect(resolveSchedulingPreferences(null)).toEqual(DEFAULT_SCHEDULING_PREFERENCES)
    expect(resolveSchedulingPreferences({})).toEqual(DEFAULT_SCHEDULING_PREFERENCES)
  })

  it('never produces NaN from a null column', () => {
    // A NaN buffer would widen every busy span to nothing and hand the model
    // the whole day as free.
    const prefs = resolveSchedulingPreferences({ buffer_minutes: null, day_start_hour: null })
    expect(Number.isFinite(prefs.bufferMinutes)).toBe(true)
    expect(prefs.bufferMinutes).toBe(15)
  })

  it('reads stored preferences', () => {
    const prefs = resolveSchedulingPreferences({
      buffer_minutes: 30, day_start_hour: 8, day_end_hour: 18, max_daily_scheduled_hours: 6,
    })
    expect(prefs).toEqual({
      bufferMinutes: 30, dayStartHour: 8, dayEndHour: 18, maxDailyScheduledHours: 6,
    })
  })

  it('clamps out-of-range values instead of trusting them', () => {
    const prefs = resolveSchedulingPreferences({ buffer_minutes: 9999, max_daily_scheduled_hours: 0 })
    expect(prefs.bufferMinutes).toBe(120)
    expect(prefs.maxDailyScheduledHours).toBe(1)
  })

  it('rejects an inverted day rather than returning no free time at all', () => {
    const prefs = resolveSchedulingPreferences({ day_start_hour: 20, day_end_hour: 6 })
    expect(prefs.dayStartHour).toBe(9)
    expect(prefs.dayEndHour).toBe(21)
  })

  it('lets an explicit buffer_time rule outrank the settings slider', () => {
    const prefs = resolveSchedulingPreferences({ buffer_minutes: 5 }, 30)
    expect(prefs.bufferMinutes).toBe(30)
  })

  it('honours a zero buffer set by rule, rather than treating it as absent', () => {
    expect(resolveSchedulingPreferences({ buffer_minutes: 30 }, 0).bufferMinutes).toBe(0)
  })
})

describe('bufferMinutesFromRules', () => {
  it('returns null when no buffer rule exists', () => {
    expect(bufferMinutesFromRules(null)).toBeNull()
    expect(bufferMinutesFromRules([])).toBeNull()
    expect(bufferMinutesFromRules([{ parsed_condition: { type: 'time_constraint' } as any }])).toBeNull()
  })

  it('extracts the buffer from a buffer_time rule', () => {
    expect(bufferMinutesFromRules([
      { parsed_condition: { type: 'buffer_time', buffer_minutes: 20 } as any },
    ])).toBe(20)
  })

  it('takes the most protective when several are set', () => {
    expect(bufferMinutesFromRules([
      { parsed_condition: { type: 'buffer_time', buffer_minutes: 10 } as any },
      { parsed_condition: { type: 'buffer_time', buffer_minutes: 45 } as any },
    ])).toBe(45)
  })

  it('ignores a malformed rule instead of throwing', () => {
    expect(bufferMinutesFromRules([
      { parsed_condition: { type: 'buffer_time' } as any },
      { parsed_condition: null },
    ])).toBeNull()
  })
})
