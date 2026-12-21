import type { CreateScheduleIntent } from '@/lib/scheduling/schema'
import { normalizeReminderSchedule, type ReminderScheduleEntry } from '@/lib/notifications/reminderQueue'

/** Converts assistant intent into an explicit schedule or delegates to account defaults. */
export class AssistantReminderPolicy {
  resolve(
    event: CreateScheduleIntent['event'],
    timezone: string,
    existingSchedule?: unknown,
  ): ReminderScheduleEntry[] | undefined {
    if (event.reminder_mode === 'none') return []
    const hasCustomTimes = event.reminder_minutes.length > 0 || event.reminder_local_times.length > 0
    if (event.reminder_mode !== 'custom' && !hasCustomTimes) {
      return existingSchedule === undefined ? undefined : normalizeReminderSchedule(existingSchedule as never)
    }
    return [
      ...event.reminder_minutes.map((offset_minutes) => ({ offset_minutes })),
      ...event.reminder_local_times.map((local_time) => ({
        local_time, day_relation: 'event_day' as const, timezone,
      })),
    ]
  }
}
