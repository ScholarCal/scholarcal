/**
 * Pure reminder-entry logic for `ReminderPickerCard`.
 *
 * Split out of the component because the component imports `@/components/ui/*`,
 * and vitest in this repo has no `@/` alias — importing the .tsx from a test
 * fails to resolve. Keeping the rules here means they get a real unit test
 * instead of a source-grep.
 */

export type DayRelation = 'event_day' | 'day_before'

/** Mirrors `ReminderScheduleEntry` in `lib/notifications/reminderQueue.ts`. */
export type ReminderScheduleEntry =
  | { offset_minutes: number }
  | { local_time: string; day_relation: DayRelation }

export const STEP_MINUTES = 5
export const MIN_MINUTES = 5
export const MAX_MINUTES = 120
export const DEFAULT_MINUTES = 5

/** 5–120 in five-minute steps, then the coarser offsets people actually ask for. */
export const PRESETS = [15, 30, 60, 1440]

/** All-day mode: a sane waking range, in half-hour steps. */
export const DAY_START_MINUTES = 6 * 60
export const DAY_END_MINUTES = 22 * 60
export const DAY_STEP_MINUTES = 30
export const DEFAULT_TIME_MINUTES = 9 * 60

export function label(minutes: number): string {
  if (minutes >= 1440) {
    const days = minutes / 1440
    return `${days} day${days === 1 ? '' : 's'} before`
  }
  if (minutes >= 60) {
    const hours = minutes / 60
    return `${hours} hour${hours === 1 ? '' : 's'} before`
  }
  return `${minutes} minutes before`
}

/** Minutes past midnight → "17:00", the wire format for a local_time entry. */
export function toLocalTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function clockLabel(minutes: number): string {
  const h24 = Math.floor(minutes / 60)
  const m = minutes % 60
  const suffix = h24 >= 12 ? 'PM' : 'AM'
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`
}

/**
 * The reminder entry the picker writes.
 *
 * The all-day branch is the whole point: a relative offset is measured from the
 * event's start, and an all-day event starts at local midnight — so "15 minutes
 * before" on an all-day task resolves to 11:45pm the *previous* night. All-day
 * events therefore get a `local_time` entry, the same shape
 * `lib/notifications/defaultReminders.ts` uses for synced all-day events.
 */
export function buildReminderEntry(opts: {
  allDay: boolean
  minutes: number
  timeMinutes: number
  dayRelation: DayRelation
}): ReminderScheduleEntry {
  return opts.allDay
    ? { local_time: toLocalTime(opts.timeMinutes), day_relation: opts.dayRelation }
    : { offset_minutes: opts.minutes }
}
