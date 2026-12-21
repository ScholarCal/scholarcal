import { describe, expect, it } from 'vitest'
import {
  REMINDER_TIMING_MINUTES,
  REMINDER_TIMING_OPTIONS,
  ReminderTimingOption,
  reminderTimingOptionFor,
} from './reminderOptions'

describe('ReminderTimingOption', () => {
  it('maps every settings option to a concrete schedule object', () => {
    expect(REMINDER_TIMING_MINUTES).toEqual([10, 30, 60, 1440])
    expect(REMINDER_TIMING_OPTIONS.map((option) => option.toScheduleEntry())).toEqual([
      { offset_minutes: 10 },
      { offset_minutes: 30 },
      { offset_minutes: 60 },
      { offset_minutes: 1440 },
    ])
  })

  it('owns the human-readable labels used by settings', () => {
    expect(REMINDER_TIMING_OPTIONS.map((option) => option.label)).toEqual([
      '10 minutes before event',
      '30 minutes before event',
      '1 hour before event',
      '1 day before event',
    ])
  })

  it('returns the stable option object for a persisted value', () => {
    expect(reminderTimingOptionFor(60)).toBe(REMINDER_TIMING_OPTIONS[2])
    expect(reminderTimingOptionFor(5)).toBeNull()
  })

  it('rejects invalid offsets at construction', () => {
    expect(() => new ReminderTimingOption(-1)).toThrow(RangeError)
    expect(() => new ReminderTimingOption(1.5)).toThrow(RangeError)
  })
})
