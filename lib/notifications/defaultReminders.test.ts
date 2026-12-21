import { describe, expect, it } from 'vitest'
import {
  ALL_DAY_DEFAULT_REMINDERS,
  DEFAULT_REMINDER_HORIZON_DAYS,
  FALLBACK_OFFSET_MINUTES,
  buildCreatedEventReminderSchedule,
  buildDefaultReminderSchedule,
  shouldApplyDefaultReminders,
} from './defaultReminders'

const NOW = new Date('2026-08-03T12:00:00.000Z')
const ON = { synced_event_reminders: true, default_reminder_minutes: [] as number[] }
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString()
const hours = (n: number) => n * 60 * 60 * 1000
const days = (n: number) => n * 24 * hours(1)

describe('buildDefaultReminderSchedule', () => {
  it('uses the fallback offset when the user has enabled reminders but set none', () => {
    expect(
      buildDefaultReminderSchedule(ON, { start_time: at(hours(3)) }, { now: NOW }),
    ).toEqual([{ offset_minutes: FALLBACK_OFFSET_MINUTES }])
  })

  it('uses every configured offset', () => {
    const schedule = buildDefaultReminderSchedule(
      { synced_event_reminders: true, default_reminder_minutes: [10, 60, 1440] },
      { start_time: at(days(2)) },
      { now: NOW },
    )
    expect(schedule).toEqual([
      { offset_minutes: 10 },
      { offset_minutes: 60 },
      { offset_minutes: 1440 },
    ])
  })

  it('returns null when the user has switched synced reminders off', () => {
    expect(
      buildDefaultReminderSchedule(
        { synced_event_reminders: false, default_reminder_minutes: [10] },
        { start_time: at(hours(3)) },
        { now: NOW },
      ),
    ).toBeNull()
  })

  it('returns null rather than guessing when settings could not be read', () => {
    expect(buildDefaultReminderSchedule(null, { start_time: at(hours(3)) }, { now: NOW })).toBeNull()
  })

  it('skips events that already started', () => {
    expect(
      buildDefaultReminderSchedule(ON, { start_time: at(-hours(1)) }, { now: NOW }),
    ).toBeNull()
  })

  it('skips events beyond the horizon so a first sync cannot flood the queue', () => {
    const beyond = buildDefaultReminderSchedule(
      ON,
      { start_time: at(days(DEFAULT_REMINDER_HORIZON_DAYS + 1)) },
      { now: NOW },
    )
    expect(beyond).toBeNull()

    // ...but the same event is picked up once it comes into range.
    const inside = buildDefaultReminderSchedule(
      ON,
      { start_time: at(days(DEFAULT_REMINDER_HORIZON_DAYS - 1)) },
      { now: NOW },
    )
    expect(inside).not.toBeNull()
  })

  it('drops offsets that would fire immediately on import', () => {
    // Event in 5 minutes, reminder configured for 60 minutes before: that moment
    // has passed, so enqueueing it would ding the instant the calendar synced.
    expect(
      buildDefaultReminderSchedule(
        { synced_event_reminders: true, default_reminder_minutes: [60] },
        { start_time: at(5 * 60 * 1000) },
        { now: NOW },
      ),
    ).toBeNull()
  })

  it('keeps only the offsets that are still ahead', () => {
    expect(
      buildDefaultReminderSchedule(
        { synced_event_reminders: true, default_reminder_minutes: [10, 600] },
        { start_time: at(hours(2)) },
        { now: NOW },
      ),
    ).toEqual([{ offset_minutes: 10 }])
  })

  it('ignores nonsense offsets', () => {
    expect(
      buildDefaultReminderSchedule(
        { synced_event_reminders: true, default_reminder_minutes: [-5, 1.5, 999_999, 30] },
        { start_time: at(hours(4)) },
        { now: NOW },
      ),
    ).toEqual([{ offset_minutes: 30 }])
  })

  describe('all-day events', () => {
    it('reminds the night before and the morning of, not by offset', () => {
      expect(
        buildDefaultReminderSchedule(ON, { start_time: at(days(3)), all_day: true }, { now: NOW }),
      ).toEqual(ALL_DAY_DEFAULT_REMINDERS)
    })

    it('uses local times regardless of the user offsets, which cannot apply', () => {
      expect(
        buildDefaultReminderSchedule(
          { synced_event_reminders: true, default_reminder_minutes: [15] },
          { start_time: at(days(3)), all_day: true },
          { now: NOW },
        ),
      ).toEqual(ALL_DAY_DEFAULT_REMINDERS)
    })

    it('still schedules one starting earlier today, whose midnight start reads as past', () => {
      expect(
        buildDefaultReminderSchedule(
          ON,
          { start_time: at(-hours(6)), all_day: true },
          { now: NOW },
        ),
      ).toEqual(ALL_DAY_DEFAULT_REMINDERS)
    })

    it('still skips one from last week', () => {
      expect(
        buildDefaultReminderSchedule(
          ON,
          { start_time: at(-days(7)), all_day: true },
          { now: NOW },
        ),
      ).toBeNull()
    })
  })
})

describe('shouldApplyDefaultReminders', () => {
  it('applies when the event has no schedule', () => {
    expect(shouldApplyDefaultReminders(null)).toBe(true)
    expect(shouldApplyDefaultReminders(undefined)).toBe(true)
    expect(shouldApplyDefaultReminders([])).toBe(true)
  })

  it('never overwrites a reminder the user set by hand', () => {
    expect(shouldApplyDefaultReminders([{ offset_minutes: 45 }])).toBe(false)
  })

  it('handles legacy rows that stored the schedule as JSON text', () => {
    expect(shouldApplyDefaultReminders('[]')).toBe(true)
    expect(shouldApplyDefaultReminders('')).toBe(true)
    expect(shouldApplyDefaultReminders('[{"offset_minutes":30}]')).toBe(false)
  })
})

describe('buildCreatedEventReminderSchedule', () => {
  it('maps every selected settings time into a channel-neutral schedule entry', () => {
    expect(buildCreatedEventReminderSchedule(
      { default_reminder_minutes: [10, 30, 60, 1440] },
      { start_time: at(days(3)) },
    )).toEqual([
      { offset_minutes: 10 },
      { offset_minutes: 30 },
      { offset_minutes: 60 },
      { offset_minutes: 1440 },
    ])
  })

  it('treats an empty created-event preference as no reminders', () => {
    expect(buildCreatedEventReminderSchedule(
      { default_reminder_minutes: [] },
      { start_time: at(days(3)) },
    )).toEqual([])
  })

  it('uses the all-day wall-clock objects for created all-day events', () => {
    expect(buildCreatedEventReminderSchedule(
      { default_reminder_minutes: [10] },
      { start_time: at(days(3)), all_day: true },
    )).toEqual(ALL_DAY_DEFAULT_REMINDERS)
  })
})
