import { AgentMailSignature } from '@/lib/mail/AgentMailSignature'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { StepResult } from './types'
import { HELD_EMAIL_NOTICE, heldEmailDesk } from '@/lib/mail/heldEmails'
import { currentAgentFeature } from '@/lib/integrations/googleMcp/origin'
import { addCalendarDays, crossesMidnight } from '@/lib/scheduling/validate'
import { commitEvent } from '@/lib/scheduling/commitEvent'
import { expandCoreRecurrence } from '@/lib/scheduling/recurrence'
import { upsertContactFromEvent } from '@/lib/contacts/autoPopulate'
import { NegotiationEngine } from '@/lib/agent/negotiator'
import { getTimezoneOffsetString } from '@/lib/utils/timezone'
import { dispatchMcpToolCall } from '@/lib/mcp/dispatch'
import { findConflictAlternative, DEFAULT_CONFLICT_ALTERNATIVE_SEARCH_DAYS } from '@/lib/scheduling/conflictAlternatives'
import { syncEventReminderQueue } from '@/lib/notifications/reminderQueue'
import { generateStudyBlocks, DEFAULT_PREFERENCES as STUDY_PLANNER_DEFAULTS } from '@/lib/planning/studyPlanner'
import { loadSchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'
import { getTimezoneOffsetMinutes } from '@/lib/utils/timezone'
import { PERSONAL_CALENDAR_ID, resolveWritableCalendarDestination } from '@/lib/sharedCalendars/destination'
import {
  destinationColumnValue,
  normalizeCalendarId,
  planRelocation,
  type RelocatableEvent,
  type RelocationSelection,
} from '@/lib/scheduling/eventRelocation'

export async function executeMcpToolCall(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
): Promise<StepResult> {
  const connectionId = params.connection_id
  const toolName = params.tool_name
  const args = params.arguments
  if (typeof connectionId !== 'string' || typeof toolName !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) {
    return { status: 'failed', error: 'MCP call requires connection_id, tool_name, and object arguments' }
  }
  try {
    const output = await dispatchMcpToolCall({
      db: supabase,
      userId,
      connectionId,
      toolName,
      args: args as Record<string, unknown>,
    })
    return { status: 'completed', result: { connectionId, toolName, output } }
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : 'MCP tool call failed' }
  }
}

// ── check_availability ──────────────────────────────────────────────────────
// Queries user_events for conflicts in the given time range.
export async function executeCheckAvailability(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  _priorResults?: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const { date, end_date, start_time, end_time, all_day } = params as {
    date?: string
    end_date?: string
    start_time?: string
    end_time?: string
    all_day?: boolean
  }

  if (!date || (all_day !== true && (!start_time || !end_time))) {
    return { status: 'failed', error: 'Missing date, or start_time/end_time for a timed availability check' }
  }

  let timezone = (params.timezone as string | undefined) ?? null
  if (!timezone) {
    const { data: settings } = await supabase
      .from('user_settings')
      .select('timezone')
      .eq('user_id', userId)
      .single()
    timezone = (settings?.timezone as string | undefined) ?? 'UTC'
  }

  const startClock = all_day ? '00:00' : start_time!
  const inclusiveEndDate = end_date ?? date
  const endDate = all_day
    ? (() => {
      const value = new Date(`${inclusiveEndDate}T12:00:00Z`)
      if (!Number.isFinite(value.getTime())) return ''
      value.setUTCDate(value.getUTCDate() + 1)
      return value.toISOString().slice(0, 10)
    })()
    : inclusiveEndDate
  const endClock = all_day ? '00:00' : end_time!
  if (!endDate || endDate < date) {
    return { status: 'failed', error: 'Invalid availability date range' }
  }

  const startOffset = timezone && timezone !== 'UTC'
    ? getTimezoneOffsetString(date, startClock, timezone)
    : 'Z'
  const endOffset = timezone && timezone !== 'UTC'
    ? getTimezoneOffsetString(endDate, endClock, timezone)
    : 'Z'

  const startValue = new Date(`${date}T${startClock}:00${startOffset}`)
  const endValue = new Date(`${endDate}T${endClock}:00${endOffset}`)
  if (!Number.isFinite(startValue.getTime()) || !Number.isFinite(endValue.getTime()) || endValue <= startValue) {
    return { status: 'failed', error: 'Invalid availability time range' }
  }
  const startIso = startValue.toISOString()
  const endIso = endValue.toISOString()

  let conflictQuery = supabase
    .from('user_events')
    .select('id, title, start_time, end_time')
    .eq('user_id', userId)
    .in('status', ['confirmed', 'scheduled', 'tentative'])
    .lt('start_time', endIso)
    .gt('end_time', startIso)
  // Timed scheduling treats all-day entries as informational, matching the
  // canonical commit path and batch-confirm availability check. An all-day
  // availability request still considers every overlapping event.
  if (all_day !== true) conflictQuery = conflictQuery.or('all_day.is.null,all_day.eq.false')
  const { data: conflicts, error } = await conflictQuery

  if (error) {
    return { status: 'failed', error: error.message }
  }

  const available = !conflicts || conflicts.length === 0
  return {
    status: 'completed',
    result: { available, conflicts: conflicts ?? [], date, end_date, start_time, end_time, all_day: all_day === true },
  }
}

// ── resolve_contact ─────────────────────────────────────────────────────────
// Looks up contacts table by name. Returns email if single match found.
export async function executeResolveContact(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  _priorResults?: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const name = params.name as string | undefined
  if (!name) {
    return { status: 'completed', result: { resolved: false, reason: 'No name provided' } }
  }

  const { data: matches, error } = await supabase
    .from('contacts')
    .select('id, name, email, role, organization')
    .eq('user_id', userId)
    .ilike('name', `%${name}%`)
    .limit(5)

  if (error) {
    // contacts table might not exist yet — graceful fallback
    return { status: 'completed', result: { resolved: false, name, reason: error.message } }
  }

  if (!matches || matches.length === 0) {
    return { status: 'completed', result: { resolved: false, name, reason: 'No matching contact found' } }
  }

  if (matches.length === 1) {
    return {
      status: 'completed',
      result: { resolved: true, name: matches[0].name, email: matches[0].email, contact: matches[0] },
    }
  }

  // Multiple matches — return list for disambiguation
  return {
    status: 'failed',
    error: `Multiple contacts match "${name}": ${matches.map(m => `${m.name} (${m.email ?? 'no email'})`).join(', ')}. Please be more specific.`,
  }
}

// ── create_event ────────────────────────────────────────────────────────────
// Wraps commitEvent() — the single source of truth for all event writes.
export async function executeCreateEvent(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  priorResults: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const {
    title, date, end_date, start_time, end_time, description, location, color, tags,
    all_day, reminder_minutes, reminder_local_times, reminder_mode, force, override_start_iso, override_end_iso,
    recurrence_rule,
    shared_calendar_id,
  } = params as {
    title?: string
    date?: string
    end_date?: string
    start_time?: string
    end_time?: string
    description?: string
    location?: string
    color?: string
    tags?: string[]
    all_day?: boolean
    reminder_minutes?: number[]
    reminder_local_times?: string[]
    reminder_mode?: 'default' | 'none' | 'custom'
    // Set by resolveConflictStep when the user forces a previously-conflicting
    // time, or accepts the suggested alternative computed below.
    force?: boolean
    override_start_iso?: string
    override_end_iso?: string
    recurrence_rule?: string | null
    shared_calendar_id?: string | null
  }

  if (!title || !date || (all_day !== true && (!start_time || !end_time))) {
    return { status: 'failed', error: 'Missing required fields: title, date, and event times unless all_day is true' }
  }
  if (end_date && end_date < date) return { status: 'failed', error: 'end_date must be on or after date' }

  // Check if a prior availability step found conflicts
  for (const [, result] of priorResults) {
    if (result.available === false && result.conflicts) {
      // Don't auto-fail — commitEvent has its own conflict check with force option
    }
  }

  // Resolve contact email from prior steps if available
  let resolvedEmail: string | null = null
  for (const [, result] of priorResults) {
    if (result.resolved === true && result.email) {
      resolvedEmail = result.email as string
    }
  }

  let timezone = (params.timezone as string | undefined) ?? null
  if (!timezone) {
    const { data: settings } = await supabase
      .from('user_settings')
      .select('timezone')
      .eq('user_id', userId)
      .single()
    timezone = (settings?.timezone as string | undefined) ?? 'UTC'
  }

  const startClock = all_day ? '00:00' : start_time!
  const inclusiveEndDate = end_date ?? date
  const endCalendarDate = all_day
    ? (() => {
      const value = new Date(`${inclusiveEndDate}T12:00:00Z`)
      value.setUTCDate(value.getUTCDate() + 1)
      return value.toISOString().slice(0, 10)
    })()
    : inclusiveEndDate
  const endClock = all_day ? '00:00' : end_time!
  const startOffset = timezone && timezone !== 'UTC'
    ? getTimezoneOffsetString(date, startClock, timezone)
    : 'Z'
  const endOffset = timezone && timezone !== 'UTC'
    ? getTimezoneOffsetString(endCalendarDate, endClock, timezone)
    : 'Z'

  const startIso = override_start_iso ?? new Date(`${date}T${startClock}:00${startOffset}`).toISOString()
  const endIso = override_end_iso ?? new Date(`${endCalendarDate}T${endClock}:00${endOffset}`).toISOString()
  // REM-012: a step without reminder times means "not specified", so leave the
  // schedule undefined and let commitEvent apply the account default. Passing
  // [] here stored "never remind" on every workflow-created event.
  const customReminders = [
    ...(reminder_minutes ?? []).map((offset_minutes) => ({ offset_minutes })),
    ...(reminder_local_times ?? []).map((local_time) => ({ local_time, day_relation: 'event_day' as const, timezone })),
  ]
  const reminderSchedule = reminder_mode === 'none'
    ? []
    : customReminders.length > 0 ? customReminders : undefined

  let sharedCalendarId: string | null = null
  let destinationName = 'Personal'
  if (shared_calendar_id) {
    const destination = await resolveWritableCalendarDestination(supabase, userId, shared_calendar_id)
    if (!destination.ok) {
      return { status: 'failed', error: destination.message }
    }
    sharedCalendarId = destination.destination.sharedCalendarId
    destinationName = destination.destination.name
  }

  // Mirrors the non-workflow single-event create path (app/api/assistant/schedule/route.ts):
  // commitEvent doesn't expand an RRULE itself — it only materializes multiple
  // occurrence rows when the caller also supplies a pre-expanded `occurrences`
  // array. Omitting this (as this function previously did) silently drops the
  // recurrence: the event still commits, but as a single one-off row.
  const recurrenceOccurrences = recurrence_rule
    ? expandCoreRecurrence({
      firstDate: date,
      startTime: startClock,
      endTime: endClock,
      timezone: timezone ?? 'UTC',
      allDay: all_day ?? false,
      recurrenceRule: recurrence_rule,
    })
    : null

  const commitResult = await commitEvent(supabase, {
    userId,
    title,
    description: description ?? null,
    location: location ?? null,
    color: color ?? null,
    tags: tags ?? [],
    reminder_schedule: reminderSchedule,
    timezone,
    all_day: all_day ?? false,
    start_time: startIso,
    end_time: endIso,
    recurrence_rule: recurrence_rule ?? null,
    sharedCalendarId,
    checkSharedConflicts: true,
    occurrences: recurrenceOccurrences
      ? recurrenceOccurrences.map((occurrence) => ({ start_time: occurrence.start_time, end_time: occurrence.end_time }))
      : undefined,
    source: 'ai',
    force: force === true,
  })

  if (!commitResult.success) {
    if (commitResult.conflict) {
      // Mirror the single-event create path: don't just fail the step — look
      // up an alternative and let the user accept it, force the original
      // time, or skip this step, instead of aborting the whole workflow.
      const requestedStart = new Date(startIso)
      const requestedEnd = new Date(endIso)
      const directConflicts = (commitResult.conflicts ?? []) as Array<{ title: string; start_time: string; end_time: string }>

      const alternativeSearchEnd = new Date(
        requestedStart.getTime() + DEFAULT_CONFLICT_ALTERNATIVE_SEARCH_DAYS * 24 * 60 * 60 * 1000,
      )
      const { data: localBusy, error: localBusyError } = await supabase
        .from('user_events')
        .select('start_time, end_time')
        .eq('user_id', userId)
        .in('status', ['proposed', 'tentative', 'confirmed', 'scheduled'])
        .lt('start_time', alternativeSearchEnd.toISOString())
        .gt('end_time', requestedStart.toISOString())
        .order('start_time', { ascending: true })

      const suggestedTime = localBusyError
        ? null
        : findConflictAlternative(
          requestedStart,
          requestedEnd,
          [...directConflicts, ...((localBusy ?? []) as Array<{ start_time: string; end_time: string }>)],
          { timezone: timezone ?? 'UTC' },
        )

      return {
        status: 'awaiting_conflict_resolution',
        conflict: { conflicts: directConflicts, suggestedTime },
      }
    }
    return { status: 'failed', error: commitResult.error ?? 'Event creation failed' }
  }

  // Auto-populate contacts from resolved email (best-effort)
  if (resolvedEmail) {
    upsertContactFromEvent(supabase, userId, [{ email: resolvedEmail }]).catch(() => {})
  }

  return {
    status: 'completed',
    result: {
      eventId: commitResult.eventId,
      event: commitResult.event,
      resolvedEmail,
      scholarcalCalendar: {
        id: sharedCalendarId ?? 'personal',
        name: destinationName,
        kind: sharedCalendarId ? 'shared' : 'personal',
      },
    },
  }
}

// ── study_plan ──────────────────────────────────────────────────────────────
// "I need 6-7 hours for my CEN homework by Sunday" — hours plus a deadline,
// with no times given. The user should not have to decide the session
// breakdown; generateStudyBlocks spreads the hours backwards from the deadline,
// honouring the user's buffer, quiet hours and daily cap.
//
// This exists as a *step* so one message can mix deadline-driven work with
// fixed-time events ("...and my stats exam is 6-8pm today"). As a top-level
// intent it could only ever handle one item per turn.
export async function executeStudyPlan(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
): Promise<StepResult> {
  const { subject, due_date_iso, estimated_hours } = params as {
    subject?: string
    due_date_iso?: string
    estimated_hours?: number
  }

  if (!subject || !due_date_iso || typeof estimated_hours !== 'number' || !(estimated_hours > 0)) {
    return { status: 'failed', error: 'study_plan needs subject, due_date_iso and a positive estimated_hours' }
  }

  const dueDate = new Date(`${due_date_iso}T23:59:00Z`)
  if (Number.isNaN(dueDate.getTime())) {
    return { status: 'failed', error: `Invalid due date: ${due_date_iso}` }
  }

  const { data: settings } = await supabase
    .from('user_settings')
    .select('timezone')
    .eq('user_id', userId)
    .maybeSingle()
  const timezone = (settings?.timezone as string | undefined) ?? 'UTC'
  const preferences = await loadSchedulingPreferences(supabase, userId)

  const nowIso = new Date().toISOString()
  const [userEvents, externalEvents] = await Promise.all([
    supabase
      .from('user_events')
      .select('start_time, end_time')
      .eq('user_id', userId)
      .in('status', ['confirmed', 'scheduled', 'tentative', 'locked', 'proposed'])
      .gte('start_time', nowIso)
      .lte('end_time', dueDate.toISOString()),
    supabase
      .from('external_events')
      .select('start_time, end_time')
      .eq('user_id', userId)
      .gte('start_time', nowIso)
      .lte('end_time', dueDate.toISOString()),
  ])

  const blocks = generateStudyBlocks({
    dueDate,
    estimatedHours: estimated_hours,
    existingEvents: [...(userEvents.data ?? []), ...(externalEvents.data ?? [])],
    preferences: {
      ...STUDY_PLANNER_DEFAULTS,
      bufferMinutes: preferences.bufferMinutes,
      maxDailyStudyHours: Math.min(STUDY_PLANNER_DEFAULTS.maxDailyStudyHours, preferences.maxDailyScheduledHours),
    },
    timezoneOffsetMinutes: getTimezoneOffsetMinutes(timezone),
  })

  if (blocks.length === 0) {
    return {
      status: 'failed',
      error: `No open time to fit ${estimated_hours}h of "${subject}" before ${due_date_iso}`,
    }
  }

  const created: string[] = []
  for (const [index, block] of blocks.entries()) {
    const result = await commitEvent(supabase, {
      userId,
      title: `${subject} (${index + 1} of ${blocks.length})`,
      description: block.description,
      location: null,
      color: null,
      tags: [],
      reminder_schedule: [],
      timezone,
      all_day: false,
      start_time: block.start_time_iso,
      end_time: block.end_time_iso,
      recurrence_rule: null,
      source: 'ai',
      // Placement already avoided existing events and applied the buffer, so a
      // conflict here means something landed in between; skip that block rather
      // than aborting a plan that is otherwise fine.
      force: false,
    })
    if (result.success && result.eventId) created.push(result.eventId)
  }

  if (created.length === 0) {
    return { status: 'failed', error: `Could not create any sessions for "${subject}"` }
  }

  return {
    status: 'completed',
    result: {
      subject,
      blocksPlanned: blocks.length,
      blocksCreated: created.length,
      eventIds: created,
      // add_conferencing and friends read `eventId` from prior steps.
      eventId: created[0],
    },
  }
}

// ── update_event ────────────────────────────────────────────────────────────
// Moves or edits an event the user already has. The planner emits this for
// "move the quiz up", "push my exam to 2pm", "rename X" — previously it had no
// executor at all, so those workflows failed *after* the user confirmed them.
//
// `id` comes from the YOUR RELEVANT EVENTS block the assistant route puts in
// context, which lists each candidate event's UUID. An id from a prior step
// (e.g. a create_event this workflow just ran) is used as a fallback so a
// workflow can create and then adjust in one run.
export async function executeUpdateEvent(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  priorResults: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const {
    id, event_id, eventId: inputEventId, title, date, start_time, end_time, description, location, color, tags,
    all_day, reminder_minutes, reminder_local_times,
  } = params as {
    id?: string
    event_id?: string
    eventId?: string
    title?: string
    date?: string
    start_time?: string
    end_time?: string
    description?: string
    location?: string
    color?: string
    tags?: string[]
    all_day?: boolean
    reminder_minutes?: number[]
    reminder_local_times?: string[]
  }

  // Workflow params are model-produced records. The system prompt asks for
  // `id`, but older and third-party clients commonly send `event_id` or
  // `eventId`. Production received a confirmed eight-event cancellation with
  // valid `event_id` values in every step and still failed as "Missing event
  // id" because the executor read only `id`.
  let eventId = id ?? event_id ?? inputEventId ?? null
  if (!eventId) {
    for (const [, result] of priorResults) {
      if (typeof result.eventId === 'string') eventId = result.eventId
    }
  }
  if (!eventId) {
    return { status: 'failed', error: 'Missing event id — cannot tell which event to update' }
  }

  // Scoped to the caller: an id from model output must never be trusted to
  // address someone else's row.
  const { data: existing, error: loadError } = await supabase
    .from('user_events')
    .select('id, user_id, title, start_time, end_time, all_day, timezone, reminder_schedule, status, shared_calendar_id, source, last_command_id')
    .eq('id', eventId)
    .eq('user_id', userId)
    .maybeSingle()

  if (loadError) return { status: 'failed', error: `Could not load event: ${loadError.message}` }
  if (!existing) return { status: 'failed', error: 'Event not found' }

  const updates: Record<string, unknown> = {}
  if (title !== undefined) updates.title = title
  if (description !== undefined) updates.description = description
  if (location !== undefined) updates.location = location
  if (color !== undefined) updates.color = color
  if (tags !== undefined) updates.tags = tags
  if (all_day !== undefined) updates.all_day = all_day

  const nextAllDay = all_day ?? existing.all_day === true

  // Re-derive timestamps only when the user actually moved the event. A title
  // change must not silently shift the time, so each part falls back to what
  // the row already holds.
  if (date !== undefined || start_time !== undefined || end_time !== undefined || all_day !== undefined) {
    let timezone = (params.timezone as string | undefined) ?? existing.timezone ?? null
    if (!timezone) {
      const { data: settings } = await supabase
        .from('user_settings')
        .select('timezone')
        .eq('user_id', userId)
        .single()
      timezone = (settings?.timezone as string | undefined) ?? 'UTC'
    }

    const zoned = (iso: string, part: 'date' | 'clock') => {
      const d = new Date(iso)
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone!, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false,
      }).formatToParts(d)
      const get = (t: string) => fmt.find((p) => p.type === t)?.value ?? '00'
      return part === 'date'
        ? `${get('year')}-${get('month')}-${get('day')}`
        : `${get('hour')}:${get('minute')}`
    }

    const nextDate = date ?? zoned(existing.start_time as string, 'date')
    const startClock = nextAllDay ? '00:00' : (start_time ?? zoned(existing.start_time as string, 'clock'))

    const pairedTask = existing.source === 'negotiation' && existing.last_command_id?.match(/^a2a-negotiation:([^:]+):user:/)?.[1]
    if (pairedTask) {
      if (Object.keys(updates).length || end_time !== undefined || reminder_minutes !== undefined || reminder_local_times !== undefined) {
        return { status: 'failed', error: 'Move a paired meeting with only a date or start time. Submit other edits separately.' }
      }
      try {
        const { createAdminClient } = await import('@/lib/supabase/admin')
        const { requestPairedMove } = await import('@/lib/a2a/pairedMove')
        const { wallInstant } = await import('@/lib/scheduling/bookingWindow')
        const start = wallInstant(nextDate, startClock, timezone)
        const end = start + Date.parse(existing.end_time) - Date.parse(existing.start_time)
        const moveId = await requestPairedMove(createAdminClient(), userId, eventId, pairedTask,
          { start: new Date(start).toISOString(), end: new Date(end).toISOString() }, timezone)
        return { status: 'completed', result: { eventId, moveId, pendingPeerAcceptance: !!moveId } }
      } catch (error) {
        return { status: 'failed', error: error instanceof Error ? error.message : 'Could not move paired meeting' }
      }
    }
    const startOffset = timezone !== 'UTC' ? getTimezoneOffsetString(nextDate, startClock, timezone) : 'Z'
    const startIso = new Date(`${nextDate}T${startClock}:00${startOffset}`).toISOString()

    let endIso: string
    if (nextAllDay) {
      // All-day rows are stored as an exclusive midnight-to-midnight span, the
      // same convention executeCreateEvent uses.
      const endCalendarDate = (() => {
        const value = new Date(`${nextDate}T12:00:00Z`)
        value.setUTCDate(value.getUTCDate() + 1)
        return value.toISOString().slice(0, 10)
      })()
      const endOffset = timezone !== 'UTC' ? getTimezoneOffsetString(endCalendarDate, '00:00', timezone) : 'Z'
      endIso = new Date(`${endCalendarDate}T00:00:00${endOffset}`).toISOString()
    } else if (end_time !== undefined) {
      // 11:30 PM to 12:30 AM ends on the next day (AST-077).
      const endDay = crossesMidnight(startClock, end_time) ? addCalendarDays(nextDate, 1) : nextDate
      const endOffset = timezone !== 'UTC' ? getTimezoneOffsetString(endDay, end_time, timezone) : 'Z'
      endIso = new Date(`${endDay}T${end_time}:00${endOffset}`).toISOString()
    } else {
      // "Move the quiz to 11am" gives a start and no end. Preserve the event's
      // duration rather than its old end clock-time — reusing the stored 10:00
      // against a new 11:00 start produces an event that ends before it begins.
      const durationMs =
        new Date(existing.end_time as string).getTime() - new Date(existing.start_time as string).getTime()
      endIso = new Date(new Date(startIso).getTime() + durationMs).toISOString()
    }

    if (new Date(endIso) <= new Date(startIso)) {
      return { status: 'failed', error: 'Event must end after it starts' }
    }

    updates.start_time = startIso
    updates.end_time = endIso
    updates.timezone = timezone
  }

  if (reminder_minutes !== undefined || reminder_local_times !== undefined) {
    updates.reminder_schedule = [
      ...(reminder_minutes ?? []).map((offset_minutes) => ({ offset_minutes })),
      ...(reminder_local_times ?? []).map((local_time) => ({
        local_time,
        day_relation: 'event_day' as const,
      })),
    ]
  }

  if (Object.keys(updates).length === 0) {
    return { status: 'failed', error: 'No fields to update' }
  }

  const { data: updated, error: updateError } = await supabase
    .from('user_events')
    .update(updates)
    .eq('id', eventId)
    .eq('user_id', userId)
    .select()
    .single()

  if (updateError) return { status: 'failed', error: `Update failed: ${updateError.message}` }

  // Times or reminders changed → the queued jobs are now wrong. Best-effort:
  // a resync failure must not roll back an update that already landed.
  if (updates.start_time !== undefined || updates.reminder_schedule !== undefined || updates.title !== undefined) {
    await syncEventReminderQueue({
      db: supabase,
      event: updated,
      // REM-013: restore a shared twin left behind at the old title/time.
      previous: {
        title: existing.title as string | null,
        start_time: existing.start_time as string | null,
        ...('shared_calendar_id' in existing ? { shared_calendar_id: (existing as any).shared_calendar_id ?? null } : {}),
      },
    }).catch((error) => {
      console.error('[workflow.update_event.reminderSync.error]', {
        eventId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }

  return { status: 'completed', result: { eventId, event: updated } }
}

// ── cancel_event ────────────────────────────────────────────────────────────
// Soft-cancel, matching PATCH /api/events: the row stays for history and
// syncEventReminderQueue drops its pending jobs because 'canceled' is not an
// active status.
export async function executeCancelEvent(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  priorResults: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const { id, event_id, eventId: camelEventId } = params as {
    id?: string
    event_id?: string
    eventId?: string
  }

  let eventId = id ?? event_id ?? camelEventId ?? null
  if (!eventId) {
    for (const [, result] of priorResults) {
      if (typeof result.eventId === 'string') eventId = result.eventId
    }
  }
  if (!eventId) {
    return { status: 'failed', error: 'Missing event id — cannot tell which event to cancel' }
  }

  const { data: canceled, error } = await supabase
    .from('user_events')
    .update({ status: 'canceled' })
    .eq('id', eventId)
    .eq('user_id', userId)
    .select()
    .single()

  if (error) return { status: 'failed', error: `Cancel failed: ${error.message}` }
  if (!canceled) return { status: 'failed', error: 'Event not found' }

  await syncEventReminderQueue({ db: supabase, event: canceled }).catch((err) => {
    console.error('[workflow.cancel_event.reminderSync.error]', {
      eventId,
      error: err instanceof Error ? err.message : String(err),
    })
  })

  return { status: 'completed', result: { eventId, canceled: true, event: canceled } }
}

// ── add_conferencing ────────────────────────────────────────────────────────
// Adds Meet or Teams link to an already-created event.
// Reads eventId from a prior create_event step result.
export async function executeAddConferencing(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  priorResults: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const confType = (params.type as string) ?? 'meet'
  if (confType === 'zoom') {
    return { status: 'failed', error: 'Zoom meeting creation is still in progress. Use Google Meet or Microsoft Teams for now.' }
  }
  if (confType !== 'meet' && confType !== 'teams') {
    return { status: 'failed', error: `Unsupported conferencing provider: ${confType}` }
  }

  // Find the event from a prior create_event step
  let eventId: string | null = null

  for (const [, result] of priorResults) {
    if (result.eventId && result.event) {
      eventId = result.eventId as string
    }
  }

  if (!eventId) {
    return { status: 'failed', error: 'No event found from prior steps to add conferencing to' }
  }

  // Reload the canonical row instead of re-committing the intentionally small
  // workflow result. This preserves metadata and supplies an optimistic version
  // check if another client edits the event between workflow steps.
  const { data: event, error: eventError } = await (supabase as any)
    .from('user_events')
    .select('id,title,description,location,color,tags,reminder_schedule,start_time,end_time,all_day,recurrence_rule,shared_calendar_id,version')
    .eq('id', eventId)
    .eq('user_id', userId)
    .maybeSingle()
  if (eventError || !event) {
    return { status: 'failed', error: eventError?.message ?? 'Event no longer exists' }
  }
  if (event.shared_calendar_id) {
    return { status: 'failed', error: 'Video conferencing is only supported on Personal events.' }
  }

  // Use commitEvent's conferencing path by re-committing with addMeet/addTeams
  // This is a lightweight approach — commitEvent handles the full conferencing flow
  const result = await commitEvent(supabase, {
    userId,
    title: event.title,
    description: event.description,
    location: event.location,
    color: event.color,
    tags: Array.isArray(event.tags) ? event.tags : undefined,
    reminder_schedule: Array.isArray(event.reminder_schedule) ? event.reminder_schedule : undefined,
    start_time: event.start_time,
    end_time: event.end_time,
    all_day: event.all_day,
    recurrence_rule: event.recurrence_rule,
    eventId,
    expectedVersion: typeof event.version === 'number' ? event.version : undefined,
    source: 'ai',
    force: true, // skip conflict check — event already exists
    addMeet: confType === 'meet',
    addTeams: confType === 'teams',
  })

  if (!result.success) {
    const errorMsg = !result.conflict ? result.error : 'Conferencing setup failed'
    return { status: 'failed', error: errorMsg }
  }

  if (result.conferencing.type === 'none' || result.conferencing.status === 'failed') {
    return {
      status: 'failed',
      error: result.conferencing.error ?? `${confType === 'meet' ? 'Google Meet' : 'Microsoft Teams'} link creation failed`,
    }
  }

  return {
    status: 'completed',
    result: {
      eventId,
      conferencing: result.conferencing,
    },
  }
}

// ── send_email ──────────────────────────────────────────────────────────────
// Sends an email via Gmail or Outlook. This is a high-risk action (trust: confirm).
export async function executeSendEmail(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  priorResults: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const { provider, subject, body: rawBody } = params as {
    provider?: string
    to?: string[]
    to_name?: string
    subject?: string
    body?: string
  }

  // Resolve recipient: use explicit `to` array, or look up from prior resolve_contact
  let recipients = params.to as string[] | undefined
  if (!recipients || recipients.length === 0) {
    // Try to find email from a prior resolve_contact step
    for (const [, result] of priorResults) {
      if (result.resolved === true && result.email) {
        recipients = [result.email as string]
        break
      }
    }
  }

  if (!recipients || recipients.length === 0) {
    return { status: 'failed', error: 'No recipient email address available. Contact could not be resolved.' }
  }

  if (!subject || !rawBody) {
    return { status: 'failed', error: 'Missing email subject or body' }
  }

  // A workflow confirmation approves the step. Delivery still requires Send
  // on the held email, where the owner can see its recipients and contents.
  const copyList = (value: unknown) => Array.isArray(value) ? value.map(String).filter((address) => address.includes('@')) : []
  try {
    const held = await heldEmailDesk().hold(userId, currentAgentFeature() ?? 'workflow_auto_step', {
      provider: provider === 'microsoft' ? 'microsoft' : 'google',
      to: recipients,
      cc: copyList(params.cc),
      bcc: copyList(params.bcc),
      subject,
      body: rawBody,
      context: { kind: 'send_email_step' },
    })
    return { status: 'completed', result: { held: true, held_email_id: held.id, provider: held.provider, to: recipients, message: HELD_EMAIL_NOTICE } }
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : 'Could not hold email' }
  }
}

// ── draft_email ─────────────────────────────────────────────────────────────
// Returns the draft — no external side effect.
export async function executeDraftEmail(
  _supabase: SupabaseClient,
  _userId: string,
  params: Record<string, unknown>,
  _priorResults?: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const { to, subject, body } = params as { to?: string; subject?: string; body?: string }
  if (!subject || !body) {
    return { status: 'failed', error: 'Missing email subject or body' }
  }
  // A draft is shown to the user and often sent verbatim, so it carries the
  // same resolved name and the same attribution as a sent one — matching what
  // /api/mail/draft already does.
  const draftBody = (await AgentMailSignature.forUser(_supabase, _userId)).sign(body)
  return {
    status: 'completed',
    result: { draft: { to: to ?? null, subject, body: draftBody } },
  }
}

// ── suggest_study_blocks ─────────────────────────────────────────────────
// Assignment-first: proposes blocks for open tasks (Canvas assignments etc.)
// ranked by urgency; falls back to engagement-based course suggestions when
// the user has no open tasks.
export async function executeSuggestStudyBlocks(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  _priorResults?: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  try {
    const { generateStudySuggestions } = await import('@/lib/study/suggestions')
    const { generateAssignmentSuggestions } = await import('@/lib/study/assignmentSuggestions')
    const { computeWeightedReport } = await import('@/lib/study/tracker')
    const { OVERDUE_GRACE_DAYS } = await import('@/lib/planning/studyTriggers')

    const daysAhead = (params.days_ahead as number) ?? 7
    const maxBlocks = (params.max_blocks as number) ?? 5
    const now = new Date()

    // Fetch open tasks, courses, sessions, and calendar events in parallel
    const [tasksRes, coursesRes, sessionsRes, eventsRes] = await Promise.all([
      supabase
        .from('tasks')
        .select('id, title, due_at, estimated_hours, status, notes, priority, source_type')
        .eq('user_id', userId)
        .in('status', ['ready', 'in_progress'])
        .gte('due_at', new Date(now.getTime() - OVERDUE_GRACE_DAYS * 86400000).toISOString())
        .lte('due_at', new Date(now.getTime() + daysAhead * 86400000).toISOString()),
      supabase
        .from('study_courses')
        .select('id, name, weight, color, archived')
        .eq('user_id', userId)
        .eq('archived', false),
      supabase
        .from('study_sessions')
        .select('id, course_id, duration_minutes, notes, logged_at, source')
        .eq('user_id', userId)
        .gte('logged_at', new Date(now.getTime() - 30 * 86400000).toISOString()),
      supabase
        .from('user_events')
        .select('start_time, end_time')
        .eq('user_id', userId)
        .gte('start_time', now.toISOString())
        .lte('start_time', new Date(now.getTime() + daysAhead * 86400000).toISOString()),
    ])

    if (tasksRes.error) return { status: 'failed', error: tasksRes.error.message }
    if (coursesRes.error) return { status: 'failed', error: coursesRes.error.message }

    const tasks = (tasksRes.data ?? []) as import('@/lib/study/assignmentSuggestions').AssignmentTask[]
    const courses = (coursesRes.data ?? []) as import('@/lib/study/tracker').Course[]
    const sessions = (sessionsRes.data ?? []) as import('@/lib/study/tracker').Session[]
    const events = (eventsRes.data ?? []) as import('@/lib/study/suggestions').CalendarEvent[]

    // Assignment-first path
    if (tasks.length > 0) {
      const blocks = generateAssignmentSuggestions(tasks, events, { maxBlocks }, now)
      if (blocks.length > 0) {
        const overdueCount = blocks.filter((b) => b.urgency === 'overdue').length
        return {
          status: 'completed',
          result: {
            blocks,
            message:
              overdueCount > 0
                ? `Found ${blocks.length} study block suggestions for your assignments (${overdueCount} catching up on overdue work).`
                : `Found ${blocks.length} study block suggestions for your upcoming assignments.`,
          },
        }
      }
    }

    // Engagement-based fallback (no open tasks, or no free time for them)
    if (courses.length > 0) {
      const blocks = generateStudySuggestions(courses, sessions, events, {
        daysAhead,
        maxBlocks,
      })

      if (blocks.length === 0) {
        return { status: 'completed', result: { blocks: [], message: 'No study blocks needed — engagement looks good, or no free time slots available.' } }
      }

      const report = computeWeightedReport(courses, sessions)

      return {
        status: 'completed',
        result: {
          blocks,
          engagementLevel: report.engagementLevel,
          totalWeightedScore: report.totalWeightedScore,
          message: `Found ${blocks.length} study block suggestions based on your engagement (${report.engagementLevel}, score ${report.totalWeightedScore.toFixed(1)}).`,
        },
      }
    }

    return {
      status: 'completed',
      result: {
        blocks: [],
        message: 'No assignments or courses found yet. Connect your Canvas calendar or add courses in the Study Tracker to get study block suggestions.',
      },
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Study suggestion failed'
    return { status: 'failed', error: msg }
  }
}

// ── initiate_negotiation ──────────────────────────────────────────────────
// Initiates a meeting negotiation with another user's AI secretary.
export async function executeInitiateNegotiation(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  priorResults: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  let targetEmail = params.target_email as string | undefined

  // Try to resolve from a prior resolve_contact step
  if (!targetEmail) {
    for (const [, result] of priorResults) {
      if (result.resolved === true && result.email) {
        targetEmail = result.email as string
        break
      }
    }
  }

  if (!targetEmail) {
    return { status: 'failed', error: 'No target email for negotiation. Contact could not be resolved.' }
  }

  const title = (params.title as string) ?? 'Meeting'
  const durationMinutes = (params.duration_minutes as number) ?? 30

  const result = await new NegotiationEngine(supabase).initiateMeetingNegotiation(userId, targetEmail, {
    title,
    durationMinutes,
    preferredDates: (params.preferred_dates as string[]) ?? [],
    exactTime: params.exact_time as string | undefined,
    preferredTimeOfDay: params.preferred_time_of_day as 'morning' | 'afternoon' | 'evening' | 'night' | 'any' | undefined,
    location: params.location as string | undefined,
    conferencing: params.conferencing as 'meet' | 'zoom' | 'teams' | undefined,
    urgency: (params.urgency as 'low' | 'normal' | 'high') ?? 'normal',
    message: params.message as string | undefined,
  })

  if (result.status === 'error') {
    return { status: 'failed', error: result.message }
  }

  return {
    status: 'completed',
    result: {
      conversationId: result.conversationId,
      negotiationId: result.negotiationId ?? null,
      status: result.status,
      message: result.message,
    },
  }
}

// ── respond_to_negotiation ────────────────────────────────────────────────
// Responds to an incoming negotiation (accept/decline/counter).
export async function executeRespondToNegotiation(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  _priorResults?: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  const messageId = params.message_id as string | undefined
  const decision = params.decision as 'accept' | 'decline' | 'counter' | undefined
  const counterTimes = params.counter_times as { start: string; end: string }[] | undefined

  if (!messageId || !decision) {
    return { status: 'failed', error: 'Missing message_id or decision for negotiation response' }
  }

  const result = await new NegotiationEngine(supabase).handleUserDecision(userId, messageId, decision, counterTimes)

  if (!result.success) {
    return { status: 'failed', error: result.message }
  }

  return {
    status: 'completed',
    result: { message: result.message },
  }
}

/**
 * Move events that already exist onto a different calendar.
 *
 * The capability was missing entirely: `eventMetadataUpdate` omits
 * `shared_calendar_id`, so an event's calendar was fixed at creation. That left
 * both "put my imported fall classes on the shared calendar" and "move the
 * events I accidentally made privately" impossible to ask for.
 *
 * The decision of what moves is `planRelocation`'s, not this function's — a bulk
 * move onto a shared calendar publishes events to other people, and that
 * judgement is worth being able to test and inspect without a database. This
 * fetches candidates, hands them over, and writes only what comes back.
 *
 * Trust default is `confirm`, per MASTER_SPEC section 3: a bulk mutation
 * requires separate explicit confirmation, and this one is also a disclosure.
 */
// AST-080: PostgREST returns at most 1000 rows per request (db-max-rows), so the
// candidates are filtered in the query and read page by page. Reading the owner's
// events unfiltered with .limit(2000) silently dropped everything past row 1000.
const RELOCATION_PAGE_SIZE = 1000
const RELOCATION_MAX_CANDIDATES = 10000
const RELOCATION_WRITE_CHUNK = 200

function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

async function loadRelocationCandidates(
  supabase: SupabaseClient,
  userId: string,
  selection: RelocationSelection,
): Promise<{ ok: true; rows: RelocatableEvent[] } | { ok: false; message: string }> {
  const rows: RelocatableEvent[] = []
  for (let from = 0; from < RELOCATION_MAX_CANDIDATES; from += RELOCATION_PAGE_SIZE) {
    let query: any = supabase
      .from('user_events')
      .select('id, user_id, title, start_time, shared_calendar_id, source, status')
      .eq('user_id', userId)

    if (selection.eventIds && selection.eventIds.length > 0) {
      // Explicit ids override every other filter, as in matchesSelection.
      query = query.in('id', [...selection.eventIds])
    } else {
      if (selection.source) query = query.eq('source', selection.source)
      if (selection.fromCalendarId) {
        query = normalizeCalendarId(selection.fromCalendarId) === PERSONAL_CALENDAR_ID
          ? query.is('shared_calendar_id', null)
          : query.eq('shared_calendar_id', selection.fromCalendarId)
      }
      if (selection.titleContains) query = query.ilike('title', `%${escapeIlike(selection.titleContains)}%`)
      if (selection.startsOnOrAfter) query = query.gte('start_time', selection.startsOnOrAfter)
      if (selection.startsBefore) query = query.lt('start_time', selection.startsBefore)
    }

    const { data, error } = await query.order('id').range(from, from + RELOCATION_PAGE_SIZE - 1)
    if (error) return { ok: false, message: error.message }
    const page = (data ?? []) as RelocatableEvent[]
    rows.push(...page)
    if (page.length < RELOCATION_PAGE_SIZE) break
  }
  return { ok: true, rows }
}

export async function executeRelocateEvents(
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
): Promise<StepResult> {
  const {
    target_calendar_id: targetCalendarId,
    source,
    from_calendar_id: fromCalendarId,
    title_contains: titleContains,
    starts_on_or_after: startsOnOrAfter,
    starts_before: startsBefore,
    event_ids: eventIds,
  } = params as {
    target_calendar_id?: string
    source?: string
    from_calendar_id?: string
    title_contains?: string
    starts_on_or_after?: string
    starts_before?: string
    event_ids?: string[]
  }

  if (!targetCalendarId) {
    return { status: 'failed', error: 'Missing target calendar — cannot tell where to move these events' }
  }

  const resolved = await resolveWritableCalendarDestination(supabase, userId, targetCalendarId)
  if (!resolved.ok) return { status: 'failed', error: resolved.message }

  const selection: RelocationSelection = {
    ...(source ? { source } : {}),
    ...(fromCalendarId ? { fromCalendarId } : {}),
    ...(titleContains ? { titleContains } : {}),
    ...(startsOnOrAfter ? { startsOnOrAfter } : {}),
    ...(startsBefore ? { startsBefore } : {}),
    ...(eventIds && eventIds.length > 0 ? { eventIds } : {}),
  }

  const candidates = await loadRelocationCandidates(supabase, userId, selection)
  if (!candidates.ok) return { status: 'failed', error: `Could not read events: ${candidates.message}` }

  const plan = planRelocation({
    userId,
    destination: {
      id: resolved.destination.id,
      name: resolved.destination.name,
      role: resolved.destination.kind === 'personal' ? 'personal' : (resolved.destination.role ?? 'editor'),
    },
    selection,
    candidates: candidates.rows,
  })

  if (!plan.ok) return { status: 'failed', error: plan.refusal.message }

  const movingIds = plan.plan.moving.map((event) => event.id)
  // Written in chunks so a large move never builds an id list too long for one request URL.
  for (let i = 0; i < movingIds.length; i += RELOCATION_WRITE_CHUNK) {
    const { error: writeError } = await supabase
      .from('user_events')
      .update({ shared_calendar_id: destinationColumnValue(plan.plan.destination) })
      .in('id', movingIds.slice(i, i + RELOCATION_WRITE_CHUNK))
      // Re-asserted at the write, not only in the plan: the plan ran on rows read
      // a moment ago, and ownership is the thing that must not be raced.
      .eq('user_id', userId)

    if (writeError) {
      const note = i > 0 ? ` ${i} of ${movingIds.length} events were already moved.` : ''
      return { status: 'failed', error: `Move failed: ${writeError.message}.${note}` }
    }
  }

  return {
    status: 'completed',
    result: {
      moved: movingIds.length,
      movedEventIds: movingIds,
      alreadyThere: plan.plan.alreadyThere.length,
      notOwned: plan.plan.notOwned.length,
      destination: plan.plan.destination.name,
      publishedToOthers: plan.plan.publishesToOthers,
      summary: plan.plan.summary,
    },
  }
}
