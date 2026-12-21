import type { ReminderScheduleEntry } from './reminderQueue'

/**
 * One selectable default reminder time.
 *
 * Settings, event creation, and queue planning used to carry independent lists
 * of minute values and labels. Keeping each option as a domain object makes the
 * mapping explicit: the UI renders the object and the planner persists the
 * schedule entry produced by that same object.
 */
export class ReminderTimingOption {
  constructor(public readonly minutes: number) {
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 43_200) {
      throw new RangeError('Reminder timing must be a whole number from 0 to 43,200 minutes')
    }
  }

  get label(): string {
    if (this.minutes === 0) return 'When event starts'
    if (this.minutes % 1_440 === 0) {
      const days = this.minutes / 1_440
      return `${days} day${days === 1 ? '' : 's'} before event`
    }
    if (this.minutes % 60 === 0) {
      const hours = this.minutes / 60
      return `${hours} hour${hours === 1 ? '' : 's'} before event`
    }
    return `${this.minutes} minute${this.minutes === 1 ? '' : 's'} before event`
  }

  toScheduleEntry(): ReminderScheduleEntry {
    return { offset_minutes: this.minutes }
  }
}
/** The four settings choices, as stable reusable objects. */
export const REMINDER_TIMING_OPTIONS = Object.freeze([
  new ReminderTimingOption(10),
  new ReminderTimingOption(30),
  new ReminderTimingOption(60),
  new ReminderTimingOption(1_440),
])

export const REMINDER_TIMING_MINUTES = Object.freeze(
  REMINDER_TIMING_OPTIONS.map((option) => option.minutes),
)

export function reminderTimingOptionFor(minutes: number): ReminderTimingOption | null {
  return REMINDER_TIMING_OPTIONS.find((option) => option.minutes === minutes) ?? null
}
