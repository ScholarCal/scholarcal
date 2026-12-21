import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import type { ConferencingResult } from '@/lib/integrations/types'
import { ProviderRegistry } from '@/lib/providers/registry'
import type { ConferencingType } from '@/lib/providers/types'
import { syncEventReminderQueue, type ReminderTwinKey } from '@/lib/notifications/reminderQueue'
import type { ReminderScheduleEntry } from '@/lib/notifications/reminderQueue'
import { resolveCreatedEventReminderSchedule } from '@/lib/notifications/defaultReminders'

export type CommitPayload = {
  userId: string
  title: string
  start_time: string   // ISO datetime
  end_time: string     // ISO datetime
  description?: string | null
  location?: string | null
  color?: string | null
  tags?: string[]
  reminder_schedule?: ReminderScheduleEntry[]
  timezone?: string
  all_day?: boolean
  recurrence_rule?: string | null
  /** ScholarCal destination. null/omitted means Personal; a UUID means one shared calendar. */
  sharedCalendarId?: string | null
  /** Assistant only, after checking write access to this destination. */
  checkSharedConflicts?: boolean
  occurrences?: Array<{ start_time: string; end_time: string }>
  commandId?: string
  availabilityVerification?: 'not_required' | 'verified' | 'overridden' | 'failed'
  source?: string
  addMeet?: boolean      // request Meet link
  addZoom?: boolean      // reserved for future
  addTeams?: boolean     // request Teams meeting link
  googleCalendarId?: string  // target calendar for Meet (defaults to 'primary')
  force?: boolean
  eventId?: string
  expectedVersion?: number
  /** Title/start/calendar before an update, so a moved or renamed personal event restores its shared twin (REM-013). */
  previousReminderKey?: ReminderTwinKey
  excludeEventIds?: string[]
}

type CreatedEvent = {
  id: string
  title: string
  description: string | null
  start_time: string
  end_time: string
  status: string
  location?: string | null
  all_day?: boolean
  recurrence_rule?: string | null
  shared_calendar_id?: string | null
  version?: number
  reminder_schedule?: ReminderScheduleEntry[] | string | null
  source?: string | null
}

export type CommitResult =
  // INSERT succeeded. auditError is null if audit also succeeded; non-null if audit failed.
  | { success: true; eventId: string; event: CreatedEvent; auditError: string | null; reminderError: string | null; conferencing: ConferencingResult }
  // Conflict detected during pre-check (or unique violation on INSERT).
  | { success: false; conflict: true; conflicts: unknown[] }
  // Hard failure (conflict check DB error, or INSERT error unrelated to unique violation).
  | { success: false; conflict: false; error: string }

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const rawCode = (error as { code?: unknown }).code
  const code = rawCode == null ? '' : String(rawCode).trim()
  if (code === '23505') return true

  const message = error instanceof Error ? error.message : String((error as { message?: unknown }).message ?? '')
  const details = String((error as { details?: unknown }).details ?? '')
  const normalized = `${message} ${details}`.toLowerCase()
  return (
    normalized.includes('duplicate key') ||
    normalized.includes('duplicate entry') ||
    normalized.includes('already exists') ||
    normalized.includes('unique constraint') ||
    normalized.includes('violates constraint')
  )
}

type ConflictRow = { id?: string; start_time: string; end_time: string } & Record<string, unknown>
type TimeWindow = { start_time: string; end_time: string }

/** Earliest start and latest end across the windows, or null if any is unparseable. */
function windowSpan(windows: TimeWindow[]): { startIso: string; endIso: string } | null {
  let start = Infinity
  let end = -Infinity
  for (const window of windows) {
    const s = Date.parse(window.start_time)
    const e = Date.parse(window.end_time)
    if (!Number.isFinite(s) || !Number.isFinite(e)) return null
    start = Math.min(start, s)
    end = Math.max(end, e)
  }
  return { startIso: new Date(start).toISOString(), endIso: new Date(end).toISOString() }
}

/**
 * Rows that overlap at least one window (same strict inequalities the per-window
 * SQL used). Windows are sorted by start with a running max of their ends, so
 * each row needs one binary search: some window overlaps [rs, re) iff, among the
 * windows starting before re, the latest end is after rs.
 */
function conflictsAgainstWindows(rows: ConflictRow[], windows: TimeWindow[]): ConflictRow[] {
  const sorted = windows
    .map((w) => ({ start: Date.parse(w.start_time), end: Date.parse(w.end_time) }))
    .sort((a, b) => a.start - b.start)
  const maxEnd: number[] = []
  sorted.forEach((w, i) => { maxEnd[i] = Math.max(w.end, i > 0 ? maxEnd[i - 1] : -Infinity) })

  return rows.filter((row) => {
    const rowStart = Date.parse(row.start_time)
    const rowEnd = Date.parse(row.end_time)
    let lo = 0
    let hi = sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid].start < rowEnd) lo = mid + 1
      else hi = mid
    }
    return lo > 0 && maxEnd[lo - 1] > rowStart
  })
}

export async function commitEvent(
  supabase: SupabaseClient<Database>,
  payload: CommitPayload
): Promise<CommitResult> {
  // The generated Database type intentionally lags additive migrations during
  // rollout; runtime access remains scoped by the authenticated Supabase client.
  const db = supabase as any
  if (payload.sharedCalendarId && (payload.addMeet || payload.addTeams || payload.addZoom)) {
    return {
      success: false,
      conflict: false,
      error: 'Video conferencing is only supported on Personal events.',
    }
  }
  const requestedWindows = payload.occurrences?.length
    ? payload.occurrences
    : [{ start_time: payload.start_time, end_time: payload.end_time }]

  // Step 1 — Conflict check every occurrence (skip if force=true).
  // All-day entries (birthdays, holidays, deadlines) occupy no clock time:
  // they neither block timed events nor are blocked by them.
  if (!payload.force && (!payload.sharedCalendarId || payload.checkSharedConflicts) && payload.all_day !== true) {
    const excludedIds = [payload.eventId, ...(payload.excludeEventIds ?? [])].filter(Boolean) as string[]
    const queryConflicts = (startBefore: string, endAfter: string, verifyComplete = false) => {
      let conflictQuery = db
        .from('user_events')
        .select('id, title, start_time, end_time, status, all_day', verifyComplete ? { count: 'exact' } : undefined)
        .eq(payload.sharedCalendarId ? 'shared_calendar_id' : 'user_id', payload.sharedCalendarId ?? payload.userId)
        .in('status', ['proposed', 'tentative', 'confirmed', 'scheduled'])
        .or('all_day.is.null,all_day.eq.false')
        .lt('start_time', startBefore)
        .gt('end_time', endAfter)
      for (const excludedId of excludedIds) conflictQuery = conflictQuery.neq('id', excludedId)
      return conflictQuery as Promise<{ data: ConflictRow[] | null; count?: number | null; error: { message: string } | null }>
    }

    let allConflicts: ConflictRow[] = []
    let batched = false
    if (requestedWindows.length > 1) {
      // One round trip over the series' whole span, then an in-memory sweep. A
      // 52-week series used to cost 52 sequential queries.
      const span = windowSpan(requestedWindows)
      if (span) {
        const { data, count, error } = await queryConflicts(span.endIso, span.startIso, true)
        if (error) return { success: false, conflict: false, error: error.message }
        // Count verifies completeness independently of each environment's API
        // cap. A per-window read only needs one row to prove a conflict.
        if (Array.isArray(data) && count === data.length) {
          allConflicts = conflictsAgainstWindows(data ?? [], requestedWindows)
          batched = true
        }
      }
    }
    if (!batched) {
      for (const window of requestedWindows) {
        const { data: conflicts, error: conflictError } = await queryConflicts(window.end_time, window.start_time)
        if (conflictError) return { success: false, conflict: false, error: conflictError.message }
        if (conflicts?.length) allConflicts.push(...conflicts)
      }
    }
    if (allConflicts.length > 0) {
      const unique = Array.from(new Map(allConflicts.map((conflict) => [conflict.id ?? JSON.stringify(conflict), conflict])).values())
      return { success: false, conflict: true, conflicts: unique }
    }
  }

  const resolvedReminderSchedule = !payload.eventId
    ? await resolveCreatedEventReminderSchedule({
      db,
      userId: payload.userId,
      event: { start_time: payload.start_time, all_day: payload.all_day ?? false },
      explicitSchedule: payload.reminder_schedule,
    })
    : payload.reminder_schedule

  // Step 2 — INSERT or UPDATE user_events
  const eventPayload = {
    title: payload.title,
    description: payload.description ?? null,
    start_time: payload.start_time,
    end_time: payload.end_time,
    status: 'confirmed',
    all_day: payload.all_day ?? false,
    is_recurring: Boolean(payload.recurrence_rule),
    recurrence_rule: payload.recurrence_rule ?? null,
    availability_verification: payload.availabilityVerification ?? 'not_required',
    ...(payload.commandId ? { last_command_id: payload.commandId } as object : {}),
    ...({ source: payload.source ?? 'ai' } as object),
    ...(payload.location != null ? { location: payload.location } as object : {}),
    ...(payload.color != null ? { color: payload.color } as object : {}),
    ...(payload.tags != null && payload.tags.length > 0 ? { tags: payload.tags } as object : {}),
    ...(resolvedReminderSchedule !== undefined
      ? { reminder_schedule: resolvedReminderSchedule ?? [] } as object
      : {}),
    ...(!payload.eventId || payload.sharedCalendarId !== undefined
      ? { shared_calendar_id: payload.sharedCalendarId ?? null } as object
      : {}),
  }

  let created: CreatedEvent | null = null
  let committedEvents: CreatedEvent[] = []
  let insertError: Error | null = null

  if (payload.eventId) {
    const updatePayload = payload.expectedVersion != null
      ? { ...eventPayload, version: payload.expectedVersion + 1 }
      : eventPayload
    let updateQuery = db
      .from('user_events')
      .update(updatePayload)
      .eq('id', payload.eventId)
      .eq('user_id', payload.userId)
    if (payload.expectedVersion != null) updateQuery = updateQuery.eq('version', payload.expectedVersion)
    const { data: updated, error } = await updateQuery
      .select('id, title, description, location, start_time, end_time, status, all_day, recurrence_rule, shared_calendar_id, version, reminder_schedule, source')
      .maybeSingle()

    created = updated
    committedEvents = updated ? [updated as CreatedEvent] : []
    insertError = error ?? (!updated && payload.expectedVersion != null
      ? new Error('EVENT_VERSION_CONFLICT')
      : null)
  } else if (requestedWindows.length > 1 && payload.recurrence_rule) {
    const rootId = crypto.randomUUID()
    const rows = requestedWindows.map((window, index) => ({
      id: index === 0 ? rootId : crypto.randomUUID(),
      user_id: payload.userId,
      ...eventPayload,
      // The command identifies the series mutation. Only the root owns that
      // key; copying it to every occurrence would violate the idempotency
      // unique index and make every recurring create fail at insert time.
      last_command_id: index === 0 ? payload.commandId ?? null : null,
      start_time: window.start_time,
      end_time: window.end_time,
      is_recurring: index === 0,
      recurrence_rule: index === 0 ? payload.recurrence_rule : null,
      parent_event_id: index === 0 ? null : rootId,
    }))
    const { data: insertedRows, error } = await db
      .from('user_events')
      .insert(rows as never)
      .select('id, title, description, location, start_time, end_time, status, all_day, recurrence_rule, shared_calendar_id, version, reminder_schedule, source')
    committedEvents = (insertedRows as unknown as CreatedEvent[] | null) ?? []
    created = committedEvents.find((row) => row.id === rootId) ?? null
    insertError = error
  } else {
    const { data: inserted, error } = await db
      .from('user_events')
      .insert({ user_id: payload.userId, ...eventPayload } as never)
      .select('id, title, description, location, start_time, end_time, status, all_day, recurrence_rule, shared_calendar_id, version, reminder_schedule, source')
      .single()

    created = inserted
    committedEvents = inserted ? [inserted as CreatedEvent] : []
    insertError = error
  }

  if (insertError || !created) {
    if (isUniqueViolation(insertError) && payload.commandId) {
      const { data: recovered } = await db
        .from('user_events')
        .select('id, title, description, location, start_time, end_time, status, all_day, recurrence_rule, shared_calendar_id, version, reminder_schedule, source')
        .eq('user_id', payload.userId)
        .eq('last_command_id', payload.commandId)
        .maybeSingle()
      if (recovered) {
        created = recovered as CreatedEvent
        committedEvents = [created]
        insertError = null
      }
    }
    if ((insertError || !created) && isUniqueViolation(insertError)) {
      return { success: false, conflict: true, conflicts: [] }
    }
    if (insertError || !created) {
      return { success: false, conflict: false, error: insertError?.message ?? 'Insert failed' }
    }
  }

  let reminderError: string | null = null
  try {
    for (const committedEvent of committedEvents) {
      await syncEventReminderQueue({
        db: supabase,
        event: {
          id: committedEvent.id,
          user_id: payload.userId,
          title: committedEvent.title,
          start_time: committedEvent.start_time,
          end_time: committedEvent.end_time,
          all_day: committedEvent.all_day ?? payload.all_day ?? false,
          timezone: payload.timezone,
          version: committedEvent.version ?? 1,
          status: committedEvent.status,
          source: committedEvent.source ?? payload.source ?? 'ai',
          reminder_schedule: committedEvent.reminder_schedule
            ?? resolvedReminderSchedule
            ?? [],
        },
        previous: payload.eventId && committedEvent.id === payload.eventId ? payload.previousReminderKey ?? null : null,
      })
    }
  } catch (error: unknown) {
    reminderError = error instanceof Error ? error.message : 'Unknown reminder sync failure'
    console.error('[commitEvent.reminderSync.failed]', {
      eventId: created.id,
      userId: payload.userId,
      error: reminderError,
    })
  }

  let conferencing: ConferencingResult = {
    type: 'none',
    conferenceLink: null,
    conferenceId: null,
    conferenceHostLink: null,
    conferenceMetadata: {},
    status: 'success',
    error: null,
  }

  const conferencingType: ConferencingType | null = payload.addMeet
    ? 'meet'
    : payload.addTeams
      ? 'teams'
      : payload.addZoom
        ? 'zoom'
        : null

  if (conferencingType) {
    const provider = ProviderRegistry
      .forUser(supabase as never, payload.userId)
      .getConferencing(conferencingType)

    if (provider) {
      const outcome = await provider.createMeeting({
        title: payload.title,
        start_time: payload.start_time,
        end_time: payload.end_time,
        description: payload.description,
        location: payload.location,
        ...(conferencingType === 'meet' && payload.googleCalendarId
          ? { calendarId: payload.googleCalendarId }
          : {}),
      })

      conferencing = outcome.conferencing

      // A provider-side event was created — record the conference details and
      // the mirror link, regardless of whether the link is still pending.
      if (outcome.externalEventId) {
        await db
          .from('user_events')
          .update({
            conference_type: conferencingType,
            conference_link: conferencing.conferenceLink,
            conference_id: conferencing.conferenceId,
            conference_host_link: conferencing.conferenceHostLink,
            conference_metadata: conferencing.conferenceMetadata,
          })
          .eq('id', created.id)

        await db
          .from('event_links')
          .insert({
            user_event_id: created.id,
            external_event_id: outcome.externalEventId,
            link_type: 'mirror',
          })
      }
    }
  }

  // Step 3 — INSERT audit_events (best-effort — event is committed regardless)
  const { error: auditError } = await db
    .from('audit_events')
    .insert({
      entity_type: 'user_event',
      entity_id: created.id,
      event_type: 'confirm',
      actor_type: 'user',
      actor_id: payload.userId,
      user_id: payload.userId,
      payload: {
        title: payload.title,
        start_time: payload.start_time,
        source: payload.source ?? 'ai',
        shared_calendar_id: payload.sharedCalendarId ?? null,
      },
    })

  return {
    success: true,
    eventId: created.id,
    event: created,
    auditError: auditError ? auditError.message : null,
    reminderError,
    conferencing,
  }
}
