import { materializeRecurringSchedule } from './materializeRecurringSchedule'
import { buildCreatedEventReminderSchedule, type DefaultReminderSettings } from '@/lib/notifications/defaultReminders'
import { syncEventReminderQueue, type ReminderSettingsRow } from '@/lib/notifications/reminderQueue'

// Columns the import needs from user_settings: the timezone for
// materialization, the reminder defaults (REM-012), and the channel settings
// syncEventReminderQueue would otherwise re-read once per imported row.
export const UPLOAD_SETTINGS_COLUMNS = [
  'timezone',
  'default_reminder_minutes',
  'synced_event_reminders',
  'notify_in_app',
  'notify_email',
  'notify_push',
  'notify_sms',
  'phone_number',
  'phone_verified_at',
  'sms_opt_out_at',
].join(',')

export function scheduleRows(input: Parameters<typeof materializeRecurringSchedule>[0], settings: DefaultReminderSettings | null) {
  return materializeRecurringSchedule(input).map((row) => ({
      ...row,
      // REM-012: an import has no per-event reminder choice, so every
      // occurrence takes the account default exactly like a new event. Omitting
      // the column stored the DB default [], which means "never remind".
      reminder_schedule: buildCreatedEventReminderSchedule(settings ?? null, {
        start_time: row.start_time,
        all_day: false,
      }),
    }))
}

export async function scheduleReminders(
  supabase: any, inserted: unknown[], settings: ReminderSettingsRow | null,
  timezone: string, userId: string, warnings: string[],
) {
    // Reminder jobs are only created when an event is written, so enqueue each
    // imported occurrence now. Best-effort: the import itself already succeeded.
    let reminderFailures = 0
    const reminderSettings = (settings ?? null) as ReminderSettingsRow | null
    for (const event of (inserted ?? []) as Array<Record<string, any>>) {
      try {
        await syncEventReminderQueue({
          db: supabase,
          event: {
            source: 'schedule_upload_ai',
            ...event,
            reminder_schedule: event.reminder_schedule ?? [],
            timezone,
          } as any,
          settingsOverride: reminderSettings,
        })
      } catch (error) {
        reminderFailures += 1
        console.error('[schedules.upload.reminderSync.error]', {
          eventId: event.id,
          userId: userId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return reminderFailures > 0
      ? [...warnings, `Reminders could not be scheduled for ${reminderFailures} imported event${reminderFailures === 1 ? '' : 's'}.`]
      : warnings
}
