/**
 * lib/settings/mappers.ts
 *
 * Pure conversion functions between the server-side UserSettings shape
 * (flat snake_case DB columns) and the client-side Settings shape
 * (nested camelCase, used by the form sub-components).
 */

import type { Settings } from '@/types/settings'
import type { UserSettings } from './schema'
import { REMINDER_TIMING_MINUTES } from '@/lib/notifications/reminderOptions'
import { parseCalendarScrollDirection } from '@/lib/calendar/scrollDirection'

/** Reminder values surfaced as toggle-able options in the UI */
export const REMINDER_OPTIONS = REMINDER_TIMING_MINUTES

/**
 * Converts a server UserSettings row into the partial Settings shape
 * consumed by the form sub-components.
 */
export function serverToLocal(us: UserSettings): Partial<Settings> {
  return {
    timeZone:     us.timezone,
    startOfWeek:  us.week_start,
    timeFormat:   us.time_format,
    showWeekNumbers: us.show_week_numbers,
    notifications: {
      enabled: us.notify_in_app,
      channels: {
        email: us.notify_email,
        push:  us.notify_push,
        sms:   us.notify_sms,
      },
      defaultTiming: REMINDER_OPTIONS.map(v => ({
        value: v,
        enabled: us.default_reminder_minutes.includes(v),
      })),
      syncedEventReminders: us.synced_event_reminders,
    },
    showPublicHolidays: us.show_public_holidays,
    publicHolidayCalendarId: us.public_holiday_calendar_id,
    calendarScrollDirection: parseCalendarScrollDirection(us.calendar_scroll_direction),
    scheduling: {
      scheduleOverClashes: us.schedule_over_clashes === true,
      bufferMinutes: us.buffer_minutes,
      dayStartHour: us.day_start_hour,
      dayEndHour: us.day_end_hour,
      maxDailyScheduledHours: us.max_daily_scheduled_hours,
    },
  }
}

/**
 * Converts local Settings state into the subset of UserSettings
 * fields that the PATCH /api/settings endpoint tracks.
 * Profile, security, darkMode, etc. are intentionally excluded.
 */
export function localToServer(s: Settings): Partial<UserSettings> {
  const masterEnabled = s.notifications?.enabled ?? true
  return {
    timezone:                 s.timeZone,
    week_start:               s.startOfWeek,
    time_format:              s.timeFormat,
    show_week_numbers:        s.showWeekNumbers,
    notify_in_app:            masterEnabled,
    // Preserve channel choices while the master switch is off. notify_in_app
    // is the master gate at planning and delivery time; erasing the other
    // toggles here made them all come back off when notifications were resumed.
    notify_email:             s.notifications?.channels?.email ?? false,
    notify_push:              s.notifications?.channels?.push  ?? false,
    notify_sms:               s.notifications?.channels?.sms   ?? false,
    synced_event_reminders: s.notifications?.syncedEventReminders ?? true,
    default_reminder_minutes: (s.notifications?.defaultTiming ?? [])
      .filter(t => t.enabled)
      .map(t => t.value),
    show_public_holidays: s.showPublicHolidays ?? false,
    public_holiday_calendar_id: s.publicHolidayCalendarId ?? 'en.usa#holiday@group.v.calendar.google.com',
    schedule_over_clashes: s.scheduling?.scheduleOverClashes ?? false,
    buffer_minutes:            s.scheduling?.bufferMinutes ?? 15,
    day_start_hour:            s.scheduling?.dayStartHour ?? 9,
    day_end_hour:              s.scheduling?.dayEndHour ?? 21,
    max_daily_scheduled_hours: s.scheduling?.maxDailyScheduledHours ?? 8,
    calendar_scroll_direction: parseCalendarScrollDirection(s.calendarScrollDirection),
  }
}

/** Only send fields that actually changed, keeping preference reconciliation bounded. */
export function changedLocalToServer(current: Settings, initial: Settings): Partial<UserSettings> {
  const next = localToServer(current)
  const previous = localToServer(initial)
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => (
      JSON.stringify(value) !== JSON.stringify(previous[key as keyof typeof previous])
    )),
  ) as Partial<UserSettings>
}
