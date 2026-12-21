/**
 * Default reminders for events synced in from linked calendars.
 *
 * The point of ScholarCal for a lot of people is that they keep using Google,
 * Outlook, or Apple and ScholarCal reminds them underneath. Until this existed,
 * events mirrored from those sources landed with `reminder_schedule` NULL and
 * were never enqueued, so a calendar could be perfectly in sync and still never
 * make a sound.
 *
 * Pure — no I/O, injected `now` — so the interesting rules are testable without
 * a database or a sync worker.
 */

import type { ReminderScheduleEntry } from '@/lib/notifications/reminderQueue'
import {
  ReminderTimingOption,
  reminderTimingOptionFor,
} from '@/lib/notifications/reminderOptions'

/**
 * Used when the event is all-day. An all-day event has no start time to offset
 * from, so relative offsets are meaningless; these are wall-clock times instead.
 * Two entries, because knowing the night before is the useful part (you can
 * still act on it) and the morning-of is the reminder you actually need.
 */
export const ALL_DAY_DEFAULT_REMINDERS: ReminderScheduleEntry[] = [
  { local_time: '20:00', day_relation: 'day_before' },
  { local_time: '09:00', day_relation: 'event_day' },
]

/** Applied when a user has enabled synced reminders but set no offsets. */
export const FALLBACK_OFFSET_MINUTES = 10

/**
 * Only schedule for events starting within this many days.
 *
 * Linking a busy calendar imports years of history and months of future in one
 * pass. Without a horizon, the first sync would enqueue thousands of jobs at
 * once. Events beyond it get picked up on a later sync as they come into range,
 * because `shouldApplyDefaultReminders` re-checks rows that still have no
 * schedule.
 */
export const DEFAULT_REMINDER_HORIZON_DAYS = 30

export type DefaultReminderSettings = {
  synced_event_reminders?: boolean | null
  default_reminder_minutes?: number[] | null
}

export type DefaultReminderEvent = {
  start_time: string
  all_day?: boolean | null
}

function validConfiguredOffsets(settings: DefaultReminderSettings): number[] {
  return [...new Set((settings.default_reminder_minutes ?? []).filter(
    (minutes) => Number.isInteger(minutes) && minutes >= 0 && minutes <= 43_200,
  ))]
}

/**
 * Default schedule for an event created in ScholarCal (UI, API, or assistant).
 *
 * Unlike synced imports, created events do not use a 10-minute fallback: an
 * empty list is an intentional "no default times" preference. The schedule has
 * no channel field so the queue fans every timing out through each enabled
 * channel strategy.
 */
export function buildCreatedEventReminderSchedule(
  settings: DefaultReminderSettings | null | undefined,
  event: DefaultReminderEvent,
): ReminderScheduleEntry[] {
  if (!settings) return []
  if (event.all_day) return [...ALL_DAY_DEFAULT_REMINDERS]

  return validConfiguredOffsets(settings).map((minutes) => (
    reminderTimingOptionFor(minutes) ?? new ReminderTimingOption(minutes)
  ).toScheduleEntry())
}

/**
 * Whether a mirrored event should receive defaults.
 *
 * Deliberately refuses to touch an event that already has a schedule: sync runs
 * repeatedly over the same rows, and re-stamping would silently overwrite a
 * reminder the user had customised by hand on that event.
 */
export function shouldApplyDefaultReminders(
  existingSchedule: unknown,
): boolean {
  if (existingSchedule == null) return true
  if (Array.isArray(existingSchedule)) return existingSchedule.length === 0
  // Legacy rows persisted the schedule as a JSON string.
  if (typeof existingSchedule === 'string') {
    const trimmed = existingSchedule.trim()
    return trimmed === '' || trimmed === '[]' || trimmed === 'null'
  }
  return false
}

/**
 * The default schedule for one synced event, or null when it should get none.
 */
export function buildDefaultReminderSchedule(
  settings: DefaultReminderSettings | null | undefined,
  event: DefaultReminderEvent,
  options: { now?: Date; horizonDays?: number } = {},
): ReminderScheduleEntry[] | null {
  // Absent settings means we could not read them, not that the user opted out —
  // but we still cannot invent a preference, so do nothing.
  if (!settings) return null
  if (settings.synced_event_reminders === false) return null

  const now = options.now ?? new Date()
  const horizonDays = options.horizonDays ?? DEFAULT_REMINDER_HORIZON_DAYS

  const start = new Date(event.start_time).getTime()
  if (!Number.isFinite(start)) return null

  // A reminder for something that already happened is noise. All-day events get
  // a day of grace because their "start" is midnight local, which can read as
  // past while the day itself is still ahead.
  const graceMs = event.all_day ? 24 * 60 * 60 * 1000 : 0
  if (start + graceMs <= now.getTime()) return null

  if (start > now.getTime() + horizonDays * 24 * 60 * 60 * 1000) return null

  if (event.all_day) return [...ALL_DAY_DEFAULT_REMINDERS]

  const configured = validConfiguredOffsets(settings)
  const offsets = configured.length > 0 ? configured : [FALLBACK_OFFSET_MINUTES]

  // Drop offsets that would already have fired — enqueueing them would fire a
  // reminder the instant the calendar syncs, which reads as a bug.
  const usable = offsets.filter((m) => start - m * 60_000 > now.getTime())
  if (usable.length === 0) return null

  return usable.map((offset_minutes) => ({ offset_minutes }))
}

/* ---------------------------------------------------------------------------
 * Applying the defaults during sync
 * ------------------------------------------------------------------------ */

import { syncEventReminderQueue } from '@/lib/notifications/reminderQueue'

/**
 * Loads the settings the defaults depend on. Call once per sync run and reuse —
 * a sync can mirror hundreds of events and this does not change between them.
 */
export async function loadReminderDefaults(
  db: any,
  userId: string,
): Promise<DefaultReminderSettings | null> {
  // Never let a preference lookup fail the calendar sync that calls it. The
  // worst outcome here is missing reminders; the worst outcome of throwing is a
  // failed sync, which loses the user's events.
  try {
    const { data, error } = await db
      .from('user_settings')
      .select('synced_event_reminders, default_reminder_minutes')
      .eq('user_id', userId)
      .maybeSingle()

    if (error || !data) return null
    return data as DefaultReminderSettings
  } catch (error) {
    console.warn('[reminders] could not read reminder defaults', {
      userId,
      error: error instanceof Error ? error.message : error,
    })
    return null
  }
}

/**
 * Preserve an explicit per-event schedule; otherwise resolve the user's
 * current defaults. All create paths call this same boundary so the assistant
 * cannot drift from the event modal or public API.
 */
export async function resolveCreatedEventReminderSchedule({
  db,
  userId,
  event,
  explicitSchedule,
}: {
  db: any
  userId: string
  event: DefaultReminderEvent
  explicitSchedule: ReminderScheduleEntry[] | null | undefined
}): Promise<ReminderScheduleEntry[]> {
  if (explicitSchedule !== undefined) return explicitSchedule ?? []
  const settings = await loadReminderDefaults(db, userId)
  return buildCreatedEventReminderSchedule(settings, event)
}

/**
 * Stamps the default schedule onto a freshly mirrored event and enqueues it.
 *
 * Best-effort by design: a reminder that fails to schedule must never fail the
 * calendar sync that produced it. The event is already safely imported at this
 * point, and losing a reminder is a far smaller failure than losing the sync.
 * Returns whether anything was scheduled, so callers can report it.
 */
export async function applyDefaultRemindersToSyncedEvent({
  db,
  event,
  settings,
  now = new Date(),
}: {
  db: any
  event: {
    id: string
    user_id: string
    title: string
    start_time: string
    end_time?: string | null
    all_day?: boolean | null
    status?: string | null
    reminder_schedule?: unknown
    source?: string | null
  }
  settings: DefaultReminderSettings | null
  now?: Date
}): Promise<boolean> {
  if (!shouldApplyDefaultReminders(event.reminder_schedule)) return false

  const schedule = buildDefaultReminderSchedule(
    settings,
    { start_time: event.start_time, all_day: event.all_day },
    { now },
  )
  if (!schedule) return false

  try {
    const { error: updateError } = await db
      .from('user_events')
      .update({ reminder_schedule: schedule } as never)
      .eq('id', event.id)
    if (updateError) throw new Error(updateError.message)

    await syncEventReminderQueue({
      db,
      event: { ...event, reminder_schedule: schedule },
      now,
    })
    return true
  } catch (error) {
    console.warn('[reminders] failed to schedule default reminder for synced event', {
      eventId: event.id,
      error: error instanceof Error ? error.message : error,
    })
    return false
  }
}
