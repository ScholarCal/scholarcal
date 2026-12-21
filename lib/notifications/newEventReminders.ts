/**
 * Reminder defaults for events that ScholarCal creates without a per-event
 * reminder choice (REM-012): agent negotiations and similar server-side
 * writes. Such paths used to omit `reminder_schedule`, so the column default
 * `[]` ("never remind") silently replaced the owner's account default.
 *
 * Kept in its own module so tests that mock `defaultReminders` or
 * `reminderQueue` wholesale are not affected.
 */
import { resolveCreatedEventReminderSchedule } from '@/lib/notifications/defaultReminders'
import { syncEventReminderQueue, type ReminderScheduleEntry } from '@/lib/notifications/reminderQueue'

/** The owner's default schedule for a new event they did not configure. */
export async function defaultScheduleForNewEvent(
  db: any,
  userId: string,
  event: { start_time: string; all_day?: boolean | null },
): Promise<ReminderScheduleEntry[]> {
  try {
    return await resolveCreatedEventReminderSchedule({
      db,
      userId,
      event: { start_time: event.start_time, all_day: event.all_day ?? false },
      explicitSchedule: undefined,
    })
  } catch (error) {
    console.warn('[reminders] could not resolve default reminders for new event', {
      userId,
      error: error instanceof Error ? error.message : error,
    })
    return []
  }
}

/**
 * Enqueue reminder jobs for a freshly created event. Best-effort: the event is
 * already committed, so a queue failure is logged and returned, never thrown.
 */
export async function enqueueNewEventReminders(
  db: any,
  event: {
    id: string
    user_id: string
    title: string
    start_time: string
    end_time?: string | null
    all_day?: boolean | null
    status?: string | null
    source?: string | null
    version?: number | null
    reminder_schedule: ReminderScheduleEntry[]
  },
): Promise<string | null> {
  if (event.reminder_schedule.length === 0) return null
  try {
    await syncEventReminderQueue({ db, event: event as any })
    return null
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[reminders] failed to enqueue reminders for new event', { eventId: event.id, error: message })
    return message
  }
}
