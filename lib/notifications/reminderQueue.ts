import { SETTINGS_DEFAULTS } from '@/lib/settings/schema'
import { resolveEventLocalReminder } from '@/lib/reminders/localTime'
import {
  reminderChannelRegistry,
  type ReminderChannel,
  type ReminderChannelSettings,
} from '@/lib/notifications/reminderChannels'
import { isSyncedReminderSource } from '@/lib/notifications/reminderSources'
import { findPersonalTwin, findSharedTwins, normalizeReminderTitle } from '../../supabase/functions/_shared/reminderTwins'

export type { ReminderChannel } from '@/lib/notifications/reminderChannels'

export type RelativeReminderScheduleEntry = {
  offset_minutes: number
  channel?: ReminderChannel
}

export type LocalTimeReminderScheduleEntry = {
  local_time: string
  day_relation: 'event_day' | 'day_before'
  timezone?: string
  channel?: ReminderChannel
}

export type ReminderScheduleEntry = RelativeReminderScheduleEntry | LocalTimeReminderScheduleEntry

export type ReminderSettingsRow = ReminderChannelSettings & {
  timezone?: string | null
  synced_event_reminders?: boolean | null
}

type ReminderEvent = {
  id: string
  user_id: string
  title: string
  start_time: string
  end_time?: string | null
  all_day?: boolean | null
  timezone?: string | null
  status?: string | null
  version?: number | null
  reminder_schedule?: ReminderScheduleEntry[] | string | null
  source?: string | null
  /** undefined = unknown (looked up); null = the user's own calendar. */
  shared_calendar_id?: string | null
}

/**
 * The title/start (and calendar) an event had before an update (REM-013 twin
 * restore). `shared_calendar_id: null` means it was on the user's own calendar.
 */
export type ReminderTwinKey = { title?: string | null; start_time?: string | null; shared_calendar_id?: string | null }

type QueueJob = {
  rule_key: string
  channel: ReminderChannel
  title: string
  body: string
  payload: Record<string, unknown>
  scheduled_for: string
  expires_at: string
  occurrence_key: string
  idempotency_key: string
}

function formatOffsetLabel(offsetMinutes: number) {
  if (offsetMinutes % 1440 === 0) {
    const days = offsetMinutes / 1440
    return `${days} day${days === 1 ? '' : 's'}`
  }
  if (offsetMinutes % 60 === 0) {
    const hours = offsetMinutes / 60
    return `${hours} hour${hours === 1 ? '' : 's'}`
  }
  return `${offsetMinutes} minute${offsetMinutes === 1 ? '' : 's'}`
}

/**
 * Accept the production legacy TEXT representation as well as the canonical
 * JSON array. Invalid entries are ignored instead of crashing event writes.
 */
export function normalizeReminderSchedule(value: ReminderEvent['reminder_schedule']): ReminderScheduleEntry[] {
  let candidate: unknown = value
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate)
    } catch {
      return []
    }
  }

  if (!Array.isArray(candidate)) return []

  const unique = new Map<string, ReminderScheduleEntry>()
  for (const raw of candidate) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    // `minutes_before` appeared in an older assistant prompt. Read it during
    // migration so those reminders are not silently lost.
    const rawChannel = row.channel
    const channel = rawChannel === 'in_app' || rawChannel === 'email'
      || rawChannel === 'push' || rawChannel === 'sms'
      ? rawChannel
      : undefined
    const offsetValue = row.offset_minutes ?? row.minutes_before
    if (offsetValue !== undefined) {
      const offset = Number(offsetValue)
      if (!Number.isInteger(offset) || offset < 0 || offset > 43_200) continue
      const normalized: RelativeReminderScheduleEntry = {
        offset_minutes: offset,
        ...(channel ? { channel } : {}),
      }
      unique.set(`relative:${offset}:${channel ?? 'defaults'}`, normalized)
      continue
    }

    const localTime = typeof row.local_time === 'string' ? row.local_time : ''
    const dayRelation = row.day_relation === 'day_before' ? 'day_before' : 'event_day'
    const timezone = typeof row.timezone === 'string' && row.timezone.trim() ? row.timezone.trim() : undefined
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(localTime)) continue
    const normalized: LocalTimeReminderScheduleEntry = {
      local_time: localTime,
      day_relation: dayRelation,
      ...(timezone ? { timezone } : {}),
      ...(channel ? { channel } : {}),
    }
    unique.set(`local:${localTime}:${dayRelation}:${timezone ?? 'event'}:${channel ?? 'defaults'}`, normalized)
  }

  return [...unique.values()].sort((a, b) => {
    if ('offset_minutes' in a && 'offset_minutes' in b) return b.offset_minutes - a.offset_minutes
    if ('local_time' in a && 'local_time' in b) return a.local_time.localeCompare(b.local_time)
    return 'offset_minutes' in a ? -1 : 1
  })
}

function isMissingRpc(error: any) {
  const code = String(error?.code ?? '')
  const message = String(error?.message ?? '').toLowerCase()
  return code === 'PGRST202' || message.includes('sync_event_notification_jobs') && message.includes('not found')
}

async function legacySyncQueue(db: any, event: ReminderEvent, jobs: QueueJob[]) {
  const { error: cancelError } = await db
    .from('notification_queue')
    .update({ status: 'canceled', last_error: null })
    .eq('user_id', event.user_id)
    .eq('entity_type', 'event')
    .eq('entity_id', event.id)
    .in('status', ['pending', 'retry', 'processing', 'failed'])

  if (cancelError) throw new Error(cancelError.message)
  if (!jobs.length) return

  const rows = jobs.map((job) => ({
    user_id: event.user_id,
    entity_type: 'event',
    entity_id: event.id,
    channel: job.channel,
    title: job.title,
    body: job.body,
    payload: job.payload,
    scheduled_for: job.scheduled_for,
    status: 'pending',
    idempotency_key: job.idempotency_key,
  }))
  const query = db.from('notification_queue')
  const result = typeof query.upsert === 'function'
    ? await query.upsert(rows, { onConflict: 'idempotency_key' })
    : await query.insert(rows)
  if (result.error) throw new Error(result.error.message)
}

function warnTwin(stage: string, eventId: string, error: unknown) {
  console.warn('[reminders.twin]', {
    stage,
    eventId,
    error: error instanceof Error ? error.message : String(error),
  })
}

/**
 * REM-013: whether the event is on a shared calendar. Callers often pass a
 * partial row, so an absent `shared_calendar_id` is read from the table.
 * Returns null when that is unknown (lookup failed); callers then fail open.
 */
async function resolveIsShared(db: any, event: ReminderEvent): Promise<boolean | null> {
  if (event.shared_calendar_id !== undefined) return event.shared_calendar_id != null
  try {
    if (typeof db?.from !== 'function') return null
    const { data, error } = await db
      .from('user_events')
      .select('shared_calendar_id')
      .eq('id', event.id)
      .eq('user_id', event.user_id)
      .maybeSingle()
    if (error || !data) return null
    return data.shared_calendar_id != null
  } catch (error) {
    warnTwin('lookup_calendar', event.id, error)
    return null
  }
}

/**
 * REM-013: after a write to a personal event (create, update, cancel, delete),
 * re-sync the same user's shared-calendar copies at the current and previous
 * title/start so their jobs are canceled (personal twin exists) or restored
 * (it moved, was renamed, canceled or deleted). Best-effort: never throws.
 */
export async function resyncSharedReminderTwins({
  db,
  userId,
  keys,
  now = new Date(),
  settingsOverride,
  excludeIds = [],
}: {
  db: any
  userId: string
  keys: ReminderTwinKey[]
  now?: Date
  settingsOverride?: ReminderSettingsRow | null
  excludeIds?: string[]
}) {
  const seen = new Set<string>(excludeIds)
  const twins: ReminderEvent[] = []
  const searched = new Set<string>()
  for (const key of keys) {
    if (!key?.title || !key.start_time) continue
    const startMs = new Date(key.start_time).getTime()
    if (!Number.isFinite(startMs)) continue
    const searchKey = `${normalizeReminderTitle(key.title)}|${startMs}`
    if (searched.has(searchKey)) continue
    searched.add(searchKey)
    try {
      for (const row of await findSharedTwins(db, { userId, title: key.title, startTime: key.start_time })) {
        if (seen.has(row.id)) continue
        seen.add(row.id)
        twins.push(row)
      }
    } catch (error) {
      warnTwin('lookup_shared', userId, error)
    }
  }
  let resynced = 0
  for (const twin of twins) {
    try {
      await syncEventReminderQueue({ db, event: twin, now, settingsOverride })
      resynced += 1
    } catch (error) {
      warnTwin('resync_shared', twin.id, error)
    }
  }
  return { resynced }
}

export async function syncEventReminderQueue({
  db,
  event,
  now = new Date(),
  settingsOverride,
  previous,
}: {
  db: any
  event: ReminderEvent
  now?: Date
  settingsOverride?: ReminderSettingsRow | null
  /** Title/start before this write, so a moved or renamed personal event restores its old shared twin. */
  previous?: ReminderTwinKey | null
}) {
  const schedule = normalizeReminderSchedule(event.reminder_schedule)
  const active = !event.status || !['canceled', 'completed'].includes(event.status)
  const eventStart = new Date(event.start_time)
  const explicitEnd = event.end_time ? new Date(event.end_time) : null
  const inferredEnd = event.all_day && !Number.isNaN(eventStart.getTime())
    ? new Date(eventStart.getTime() + 24 * 60 * 60_000)
    : eventStart
  const eventExpiry = explicitEnd && !Number.isNaN(explicitEnd.getTime()) ? explicitEnd : inferredEnd
  const canSchedule = active
    && !Number.isNaN(eventStart.getTime())
    && !Number.isNaN(eventExpiry.getTime())
    && eventExpiry > now

  let settings: ReminderSettingsRow = {
    notify_in_app: SETTINGS_DEFAULTS.notify_in_app,
    notify_email: SETTINGS_DEFAULTS.notify_email,
    notify_push: SETTINGS_DEFAULTS.notify_push,
    notify_sms: SETTINGS_DEFAULTS.notify_sms,
    phone_number: null,
    phone_verified_at: null,
    sms_opt_out_at: null,
    timezone: SETTINGS_DEFAULTS.timezone,
    synced_event_reminders: SETTINGS_DEFAULTS.synced_event_reminders,
  }

  if (schedule.length && canSchedule && settingsOverride) {
    settings = {
      notify_in_app: settingsOverride.notify_in_app ?? SETTINGS_DEFAULTS.notify_in_app,
      notify_email: settingsOverride.notify_email ?? SETTINGS_DEFAULTS.notify_email,
      notify_push: settingsOverride.notify_push ?? SETTINGS_DEFAULTS.notify_push,
      notify_sms: settingsOverride.notify_sms ?? SETTINGS_DEFAULTS.notify_sms,
      phone_number: settingsOverride.phone_number ?? null,
      phone_verified_at: settingsOverride.phone_verified_at ?? null,
      sms_opt_out_at: settingsOverride.sms_opt_out_at ?? null,
      timezone: settingsOverride.timezone ?? SETTINGS_DEFAULTS.timezone,
      synced_event_reminders: settingsOverride.synced_event_reminders ?? SETTINGS_DEFAULTS.synced_event_reminders,
    }
  } else if (schedule.length && canSchedule) {
    const { data: settingsRow, error: settingsError } = await db
      .from('user_settings')
      .select('notify_in_app,notify_email,notify_push,notify_sms,timezone,phone_number,phone_verified_at,sms_opt_out_at,synced_event_reminders')
      .eq('user_id', event.user_id)
      .maybeSingle()

    if (settingsError) throw new Error(settingsError.message)
    settings = {
      notify_in_app: settingsRow?.notify_in_app ?? SETTINGS_DEFAULTS.notify_in_app,
      notify_email: settingsRow?.notify_email ?? SETTINGS_DEFAULTS.notify_email,
      notify_push: settingsRow?.notify_push ?? SETTINGS_DEFAULTS.notify_push,
      notify_sms: settingsRow?.notify_sms ?? SETTINGS_DEFAULTS.notify_sms,
      phone_number: settingsRow?.phone_number ?? null,
      phone_verified_at: settingsRow?.phone_verified_at ?? null,
      sms_opt_out_at: settingsRow?.sms_opt_out_at ?? null,
      timezone: settingsRow?.timezone ?? SETTINGS_DEFAULTS.timezone,
      synced_event_reminders: settingsRow?.synced_event_reminders ?? SETTINGS_DEFAULTS.synced_event_reminders,
    }
  }

  const eventVersion = Number.isInteger(event.version) && Number(event.version) > 0
    ? Number(event.version)
    : 1
  const occurrenceKey = Number.isNaN(eventStart.getTime())
    ? event.start_time
    : eventStart.toISOString()
  const rules: Array<Record<string, unknown>> = []
  const jobs: QueueJob[] = []

  const sourceAllowsReminders = !isSyncedReminderSource(event.source)
    || settings.synced_event_reminders !== false

  // REM-013: a shared-calendar copy of an event the same user also has on
  // their own calendar does not remind; the personal copy does.
  const isShared = await resolveIsShared(db, event)
  let personalTwinId: string | null = null
  if (isShared && schedule.length && canSchedule && sourceAllowsReminders) {
    try {
      personalTwinId = await findPersonalTwin(db, {
        userId: event.user_id,
        title: event.title,
        startTime: event.start_time,
        excludeId: event.id,
      })
    } catch (error) {
      // Fail open: a duplicate reminder beats a missing one.
      warnTwin('lookup_personal', event.id, error)
    }
  }

  if (canSchedule && sourceAllowsReminders && !personalTwinId) {
    for (const entry of schedule) {
      const channels = reminderChannelRegistry.resolve(entry.channel, settings)
      if (!channels.length) continue
      const isRelative = 'offset_minutes' in entry
      const timezone = isRelative
        ? (event.timezone ?? settings.timezone ?? 'UTC')
        : (entry.timezone ?? event.timezone ?? settings.timezone ?? 'UTC')
      const ruleKey = isRelative
        ? `relative:${entry.offset_minutes}:${entry.channel ?? 'defaults'}`
        : `local:${entry.local_time}:${entry.day_relation}:${timezone}:${entry.channel ?? 'defaults'}`
      rules.push(isRelative ? {
        rule_key: ruleKey,
        kind: 'relative_offset',
        offset_minutes: entry.offset_minutes,
        channels,
        timezone,
      } : {
        rule_key: ruleKey,
        kind: 'local_time',
        local_time: entry.local_time,
        day_relation: entry.day_relation,
        channels,
        timezone,
      })

      const scheduledDate = isRelative
        ? new Date(eventStart.getTime() - entry.offset_minutes * 60_000)
        : resolveEventLocalReminder({
          eventStart,
          localTime: entry.local_time,
          dayRelation: entry.day_relation,
          timeZone: timezone,
        })
      // Timed offsets expire at event start except a zero-minute reminder,
      // which has one minute to dispatch. Local-time reminders on all-day
      // events remain valid until the exclusive event end.
      const expiresAt = isRelative && entry.offset_minutes === 0
        ? new Date(Math.min(eventExpiry.getTime(), eventStart.getTime() + 60_000))
        : !isRelative && event.all_day ? eventExpiry : eventStart
      // Never turn a missed offset into an immediate notification. Creating an
      // event five minutes before it starts with a 30-minute default means that
      // reminder window was missed; it does not mean "text me right now".
      if (scheduledDate <= now || scheduledDate >= expiresAt) continue

      const scheduledFor = scheduledDate.toISOString()
      const body = isRelative
        ? entry.offset_minutes === 0
          ? `${event.title} starts now.`
          : `${event.title} starts in ${formatOffsetLabel(entry.offset_minutes)}.`
        : `${event.title} is ${entry.day_relation === 'day_before' ? 'tomorrow' : 'today'}.`
      for (const channel of channels) {
        jobs.push({
          rule_key: ruleKey,
          channel,
          title: `Reminder: ${event.title}`,
          body,
          payload: {
            kind: 'event_reminder',
            event_id: event.id,
            event_version: eventVersion,
            title: event.title,
            all_day: event.all_day === true,
            start_time: event.start_time,
            source: event.source ?? null,
            timezone,
            ...(isRelative
              ? { offset_minutes: entry.offset_minutes }
              : {
                local_time: entry.local_time,
                day_relation: entry.day_relation,
              }),
            url: '/calendar',
          },
          scheduled_for: scheduledFor,
          expires_at: expiresAt.toISOString(),
          occurrence_key: occurrenceKey,
          idempotency_key: `event:${event.id}:v${eventVersion}:${occurrenceKey}:${ruleKey}:${channel}`,
        })
      }
    }
  }

  const reason = () => jobs.length
    ? null
    : !schedule.length
      ? 'no_schedule' as const
      : !active
        ? 'inactive_event' as const
        : !canSchedule
          ? 'event_started' as const
          : !sourceAllowsReminders
            ? 'synced_reminders_disabled' as const
            : personalTwinId
              ? 'duplicate_of_personal_event' as const
              : 'no_enabled_channels' as const

  // A personal write can create, move, rename or cancel the twin of a shared
  // copy, so that copy's jobs are re-planned (canceled or restored).
  const afterPersonalWrite = async () => {
    // Personal now, or personal before this write (moved onto a shared calendar).
    const wasPersonal = previous != null && 'shared_calendar_id' in previous && previous.shared_calendar_id == null
    if (isShared !== false && !wasPersonal) return
    await resyncSharedReminderTwins({
      db,
      userId: event.user_id,
      keys: [{ title: event.title, start_time: event.start_time }, ...(previous ? [previous] : [])],
      now,
      settingsOverride,
      excludeIds: [event.id],
    })
  }

  if (typeof db.rpc === 'function') {
    const { data, error } = await db.rpc('sync_event_notification_jobs', {
      p_user_id: event.user_id,
      p_event_id: event.id,
      p_event_version: eventVersion,
      p_rules: rules,
      p_jobs: jobs,
      p_now: now.toISOString(),
    })

    if (!error) {
      const result = {
        created: Number(data?.planned ?? jobs.length),
        cancelled: Number(data?.cancelled ?? 0),
        cancelled_only: jobs.length === 0,
        reason: reason(),
      }
      await afterPersonalWrite()
      return result
    }
    if (!isMissingRpc(error)) throw new Error(error.message)
  }

  // Compatibility for deployments during the additive migration rollout.
  await legacySyncQueue(db, event, jobs)
  const result = {
    created: jobs.length,
    cancelled: 0,
    cancelled_only: jobs.length === 0,
    reason: reason(),
  }
  await afterPersonalWrite()
  return result
}
