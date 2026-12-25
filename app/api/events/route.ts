import { ZoomConferencingProvider } from '@/lib/providers/zoomConferencing'
import { rebaseOccurrenceEditOntoSeries } from '@/lib/calendar/openEndedSeries'
import { parseSeriesOccurrenceId, storedEventId } from '@/lib/calendar/seriesOccurrenceId'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import type { ConferencingResult } from '@/lib/integrations/types'
import { autoPlanStudyBlocksForCalendarEvent, STUDY_TRIGGER_KEYWORDS } from '@/lib/planning/studyTriggers'
import { normalizeReminderSchedule, resyncSharedReminderTwins, syncEventReminderQueue } from '@/lib/notifications/reminderQueue'
import { resolveCreatedEventReminderSchedule } from '@/lib/notifications/defaultReminders'
import { reminderScheduleEntrySchema } from '@/lib/notifications/schema'
import {
  canWriteToSharedCalendar,
  getAccessibleEventForUser,
  listAccessibleSharedCalendars,
} from '@/lib/sharedCalendars/access'
import { checkLiveAvailability } from '@/lib/scheduling/liveAvailability'
import {
  createProviderReplicas,
  propagateProviderReplicaMutation,
  resolveCalendarDestinations,
  type DestinationResolution,
} from '@/lib/scheduling/providerDestinations'
import { claimEventCommand, failEventCommand } from '@/lib/scheduling/eventCommands'
import { noticeAssignedEventMove } from '@/lib/organizations/assignmentsMoveNotice'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const ALLOWED_STATUSES = ['proposed', 'tentative', 'confirmed', 'completed', 'canceled', 'scheduled'] as const

// Schema for PATCH metadata enrichment — all fields optional
const patchSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).optional(),
  description: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).nullable().optional(),
  tags: z.array(z.string()).nullable().optional(),
  reminder_schedule: z.array(reminderScheduleEntrySchema).nullable().optional(),
  shared_calendar_id: z.string().uuid().nullable().optional(),
  recurrence_rule: z.string().nullable().optional(),
  all_day: z.boolean().optional(),
  start_time: z.string().datetime().optional(),
  end_time: z.string().datetime().optional(),
  completed: z.boolean().optional(),
  addMeet: z.boolean().optional(),
  addZoom: z.boolean().optional(),
  addTeams: z.boolean().optional(),
  target_providers: z.array(z.enum(['google', 'microsoft', 'caldav'])).max(3).optional().default([]),
  target_calendar_ids: z.array(z.string().uuid()).max(20).optional().default([]),
  availability_override: z.boolean().optional().default(false),
  command_id: z.string().uuid().optional(),
})

// Schema for POST create
const postSchema = z.object({
  title: z.string().min(1),
  start_time: z.string().min(1),
  end_time: z.string().min(1),
  description: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).nullable().optional(),
  tags: z.array(z.string()).nullable().optional(),
  shared_calendar_id: z.string().uuid().nullable().optional(),
  all_day: z.boolean().optional(),
  status: z.enum(ALLOWED_STATUSES).optional(),
  reminder_schedule: z.array(reminderScheduleEntrySchema).nullable().optional(),
  recurrence_rule: z.string().trim().min(1).max(500).nullable().optional(),
  attendees: z.array(z.string().trim().email()).max(100).optional().default([]),
  addMeet: z.boolean().optional().default(false),
  addZoom: z.boolean().optional().default(false),
  addTeams: z.boolean().optional().default(false),
  target_providers: z.array(z.enum(['google', 'microsoft', 'caldav'])).max(3).optional().default([]),
  target_calendar_ids: z.array(z.string().uuid()).max(20).optional().default([]),
  /**
   * Additional ScholarCal shared calendars the event also appears on.
   * `shared_calendar_id` remains its home; these grant visibility only.
   */
  shared_calendar_ids: z.array(z.string().uuid()).max(20).optional().default([]),
  /**
   * The caller chose no provider calendar. Empty `target_calendar_ids` alone
   * means "use my saved defaults" (the contract every other client relies on),
   * so a picker where the person unticked everything needs a way to say so.
   * Ignored when a provider or conferencing is requested explicitly.
   */
  scholarcal_only: z.boolean().optional().default(false),
  availability_override: z.boolean().optional().default(false),
  command_id: z.string().uuid().optional(),
}).superRefine((value, context) => {
  const requestedProviders = [value.addMeet, value.addTeams, value.addZoom].filter(Boolean).length
  if (requestedProviders > 1) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['addMeet'],
      message: 'Choose only one video meeting provider.',
    })
  }
})

function toIsoOrThrow(value: string, field: string) {
  const d = new Date(value)
  if (isNaN(d.getTime())) throw new Error(`Invalid ${field}; expected ISO datetime`)
  return d.toISOString()
}

function defaultConferencing(): ConferencingResult {
  return {
    type: 'none',
    conferenceLink: null,
    conferenceId: null,
    conferenceHostLink: null,
    conferenceMetadata: {},
    status: 'success',
    error: null,
  }
}

async function attachZoom(db: any, userId: string, event: {
  id: string; title: string; start_time: string; end_time: string; version: number
}): Promise<ConferencingResult> {
  const failure = { ...defaultConferencing(), type: 'zoom' as const, status: 'failed' as const }
  try {
    const { conferencing } = await new ZoomConferencingProvider(db, userId).createMeeting({
      title: event.title, start_time: event.start_time, end_time: event.end_time,
    })
    if (!conferencing.conferenceLink || conferencing.status !== 'success') {
      return { ...failure, error: conferencing.error || 'Zoom did not return a meeting link.' }
    }
    // Never copy host credentials or the meeting password into a shareable event.
    const fields = {
      conference_type: 'zoom', conference_link: conferencing.conferenceLink,
      conference_id: conferencing.conferenceId, conference_host_link: null, conference_metadata: {},
    }
    const { error } = await db.from('user_events').update(fields)
      .eq('user_id', userId).eq('id', event.id).eq('version', event.version).select('id').single()
    if (!error) return { ...conferencing, conferenceHostLink: null, conferenceMetadata: {} }
    return { ...failure, error: 'Meeting created in Zoom but its link could not be saved.' }
  } catch {
    return { ...failure, error: 'Could not attach the Zoom meeting.' }
  }
}

async function userTimezone(db: any, userId: string): Promise<string> {
  try {
    const { data } = await db.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
    return typeof data?.timezone === 'string' && data.timezone ? data.timezone : 'America/New_York'
  } catch {
    return 'America/New_York'
  }
}

async function persistEventReceipt(db: any, payload: Record<string, unknown>) {
  const table = db.from('event_commands')
  if (typeof table?.upsert !== 'function') {
    return { error: { message: 'Event receipt storage is unavailable until the calendar reliability migration is applied.' } }
  }
  return table.upsert(payload, { onConflict: 'user_id,idempotency_key' })
}

async function cancelRecurringOccurrences(
  db: any,
  ownerUserId: string,
  rootEvent: { id: string; is_recurring?: boolean | null; recurrence_rule?: string | null },
  now: string,
): Promise<string[]> {
  if (!rootEvent.is_recurring && !rootEvent.recurrence_rule) return []

  const { data: rows, error: lookupError } = await db.from('user_events')
    .select('id,title,start_time,shared_calendar_id')
    .eq('parent_event_id', rootEvent.id)
    .eq('user_id', ownerUserId)
  if (lookupError) throw new Error(`Failed to load recurring occurrences: ${lookupError.message}`)
  const childIds = Array.isArray(rows)
    ? rows.flatMap((row: { id?: unknown }) => typeof row.id === 'string' ? [row.id] : [])
    : []
  if (childIds.length === 0) return []

  const { error: cancelError } = await db.from('user_events').update({
    status: 'canceled',
    updated_at: now,
  }).eq('parent_event_id', rootEvent.id).eq('user_id', ownerUserId)
  if (cancelError) throw new Error(`Failed to cancel recurring occurrences: ${cancelError.message}`)

  // The migration trigger invalidates each child's jobs transactionally. These
  // explicit updates also protect jobs enqueued by pre-migration deployments.
  await db.from('notification_queue').update({
    status: 'canceled',
    last_error: 'Recurring event canceled',
    updated_at: now,
  }).eq('user_id', ownerUserId).eq('entity_type', 'event').in('entity_id', childIds)
    .in('status', ['pending', 'retry', 'processing'])
  await Promise.all(childIds.map((eventId) => db.from('notification_queue').update({
    status: 'canceled',
    last_error: 'Recurring event canceled',
    updated_at: now,
  }).eq('user_id', ownerUserId).contains('payload', { event_id: eventId })
    .in('status', ['pending', 'retry', 'processing'])))

  // REM-013: canceled personal occurrences hand reminders back to their
  // shared-calendar twins (best-effort; never throws).
  const personalKeys = (rows as Array<{ title?: string | null; start_time?: string | null; shared_calendar_id?: string | null }>)
    .filter((row) => row.shared_calendar_id == null && row.title && row.start_time)
    .map((row) => ({ title: row.title, start_time: row.start_time }))
  if (personalKeys.length) {
    await resyncSharedReminderTwins({ db, userId: ownerUserId, keys: personalKeys, excludeIds: childIds })
  }

  return childIds
}

export async function POST(request: Request) {
  let claimedCommand: { db: any; idempotencyKey: string; userId?: string } | null = null
  try {
    const auth = await authenticateRequest(request, { apiKeyScope: 'agent:write' })
    if (!auth) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 })
    }
    const { supabase: authenticatedSupabase, user } = auth
    const supabase = authenticatedSupabase as any

    const rawBody = await request.json().catch(() => ({}))
    const parsed = postSchema.safeParse(rawBody)
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const body = parsed.data
    const startTimeIso = toIsoOrThrow(body.start_time, 'start_time')
    const endTimeIso = toIsoOrThrow(body.end_time, 'end_time')
    if (new Date(endTimeIso) <= new Date(startTimeIso)) {
      return NextResponse.json({ success: false, error: 'End time must be after start time' }, { status: 400 })
    }
    if (body.shared_calendar_id && (body.addMeet || body.addTeams || body.addZoom)) {
      return NextResponse.json({
        success: false,
        code: 'SHARED_CALENDAR_CONFERENCING_UNAVAILABLE',
        error: 'Video meeting links are currently available for Personal calendar events only.',
      }, { status: 400 })
    }

    const commandId = body.command_id ?? crypto.randomUUID()
    const timezone = await userTimezone(supabase as any, user.id)

    if (body.shared_calendar_id) {
      const sharedAccess = await canWriteToSharedCalendar(supabase, user.id, body.shared_calendar_id)
      if (!sharedAccess.allowed) {
        return NextResponse.json({ success: false, error: 'Forbidden', code: 'SHARED_CALENDAR_WRITE_FORBIDDEN' }, { status: 403 })
      }
    }

    // The additional calendars are checked before anything is written, with the
    // same owner/editor rule as the home calendar. Checking only afterwards (in
    // set_event_shared_calendars) left a created event behind whenever one link
    // was refused — a viewer's calendar, or one the caller had been removed from.
    const linkedSharedCalendarIds = Array.from(new Set(
      body.shared_calendar_ids.filter((calendarId) => calendarId !== body.shared_calendar_id),
    ))
    if (linkedSharedCalendarIds.length > 0) {
      const accessible = await listAccessibleSharedCalendars(supabase, user.id)
      const writable = new Set(accessible
        .filter((calendar) => calendar.role === 'owner' || calendar.role === 'editor')
        .map((calendar) => calendar.id))
      if (linkedSharedCalendarIds.some((calendarId) => !writable.has(calendarId))) {
        return NextResponse.json({ success: false, error: 'Forbidden', code: 'SHARED_CALENDAR_WRITE_FORBIDDEN' }, { status: 403 })
      }
    }

    const commandClaim = await claimEventCommand(supabase, {
      idempotencyKey: commandId,
      operation: 'create',
      ...(auth.authMode === 'api_key' ? { trustedUserId: user.id } : {}),
    })
    if (commandClaim.state === 'in_progress') {
      return NextResponse.json({ success: false, code: 'COMMAND_IN_PROGRESS', error: 'This event creation is already being processed.' }, { status: 409 })
    }
    if (commandClaim.state === 'replayed') {
      const { data: replayedEvent } = commandClaim.eventId
        ? await supabase.from('user_events').select('*').eq('id', commandClaim.eventId).eq('user_id', user.id).maybeSingle()
        : { data: null }
      return NextResponse.json({
        success: true,
        data: replayedEvent,
        receipt: commandClaim.receipt,
        idempotent: true,
        message: 'This event command was already completed; no duplicate event was created.',
      })
    }
    if (!commandClaim.compatibilityMode) claimedCommand = { db: supabase, idempotencyKey: commandId, userId: user.id }

    // All-day and multi-day entries (trips, holidays, deadlines) occupy no clock
    // time: they neither block nor are blocked by timed events, and a span of
    // many days must not collide with everything inside it.
    const skipConflictChecks = Boolean(body.shared_calendar_id) || body.all_day === true
    const availability = skipConflictChecks ? {
      verified: true, available: true, checked_at: new Date().toISOString(), providers: [], conflicts: [],
    } : await checkLiveAvailability(supabase, user.id, {
      start: new Date(startTimeIso),
      end: new Date(endTimeIso),
    })
    const { data: localConflicts, error: localConflictError } = skipConflictChecks
      ? { data: [], error: null }
      : await (supabase as any)
        .from('user_events')
        .select('id,title,start_time,end_time')
        .eq('user_id', user.id)
        .in('status', ['proposed', 'tentative', 'confirmed', 'scheduled'])
        .lt('start_time', endTimeIso)
        .gt('end_time', startTimeIso)
    if (localConflictError) {
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: localConflictError.message })
      return NextResponse.json({ success: false, error: localConflictError.message }, { status: 500 })
    }
    if ((availability.conflicts.length > 0 || (localConflicts?.length ?? 0) > 0)
      && !body.availability_override) {
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id,
        idempotencyKey: commandId,
        error: 'Schedule conflict',
      })
      return NextResponse.json({
        success: false,
        code: 'SCHEDULE_CONFLICT',
        error: 'That time conflicts with an existing busy window. Nothing was created.',
        requires_override: true,
        availability,
        conflicts: [...(localConflicts ?? []), ...availability.conflicts],
      }, { status: 409 })
    }

    const reminderSchedule = await resolveCreatedEventReminderSchedule({
      db: supabase,
      userId: user.id,
      event: { start_time: startTimeIso, all_day: body.all_day ?? false },
      explicitSchedule: body.reminder_schedule,
    })

    const payload = {
      user_id: user.id,
      title: body.title,
      description: body.description ?? null,
      start_time: startTimeIso,
      end_time: endTimeIso,
      location: body.location ?? null,
      color: body.color ?? '#3b82f6',
      all_day: body.all_day ?? false,
      status: body.status ?? 'confirmed',
      is_recurring: Boolean(body.recurrence_rule),
      recurrence_rule: body.recurrence_rule ?? null,
      availability_verification: availability.verified ? 'verified' : 'overridden',
      last_command_id: commandId,
      shared_calendar_id: body.shared_calendar_id ?? null,
      ...(body.tags ? { tags: body.tags } : {}),
      reminder_schedule: reminderSchedule,
    }

    const { data: event, error: insertError } = await supabase
      .from('user_events')
      .insert(payload)
      .select('*')
      .single()

    if (insertError || !event) {
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id,
        idempotencyKey: commandId,
        error: insertError?.message || 'Failed to create event',
      })
      return NextResponse.json({ success: false, error: insertError?.message || 'Failed to create event' }, { status: 500 })
    }

    // Additional shared calendars, once the event has an id to link to. Every
    // id was checked above (owner or editor, explicit user filter); under a
    // session the insert policy re-checks it with can_link_event_to_shared_calendar.
    // A direct insert rather than set_event_shared_calendars: that RPC reads
    // auth.uid(), which is null for an API key's service-role client, so every
    // agent-created link would fail after the event already existed.
    // A failure must not orphan the event: it exists and is already on its home
    // calendar, so the link failure is surfaced without undoing the create.
    let sharedCalendarError: string | null = null
    if (linkedSharedCalendarIds.length > 0) {
      const { error: linkError } = await (supabase as any)
        .from('shared_calendar_events')
        .insert(linkedSharedCalendarIds.map((calendarId) => ({
          calendar_id: calendarId,
          event_id: event.id,
          created_by: user.id,
        })))
      if (linkError) {
        sharedCalendarError = linkError.message
        console.error('[events.post.sharedCalendars.error]', {
          eventId: event.id,
          userId: user.id,
          code: linkError.code,
          error: linkError.message,
        })
      }
    }

    const { error: auditError } = await supabase.from('audit_events').insert({
      user_id: user.id,
      entity_type: 'user_event',
      entity_id: event.id,
      event_type: 'EVENT_CREATED',
      actor_type: 'user',
      actor_id: user.id,
      payload: { source: 'api/events', status: event.status },
    })

    let reminderError: string | null = null
    await syncEventReminderQueue({ db: supabase, event }).catch((error) => {
      reminderError = error instanceof Error ? error.message : 'Unknown reminder sync failure'
      console.error('[events.post.reminderSync.error]', {
        eventId: event.id,
        userId: user.id,
        error: reminderError,
      })
    })

    let destinationResolution: DestinationResolution = {
      calendars: [],
      warnings: [] as string[],
      mode: 'scholarcal_only' as 'explicit_calendars' | 'explicit_providers' | 'saved_defaults' | 'scholarcal_only',
    }
    let destinations: Awaited<ReturnType<typeof createProviderReplicas>> = []
    let providerOperationFailed = false
    if (!body.shared_calendar_id && (body.status ?? 'confirmed') !== 'completed' && (body.status ?? 'confirmed') !== 'canceled') {
      try {
        const requestedProviders = Array.from(new Set([
          ...body.target_providers,
          ...(body.addMeet ? ['google' as const] : []),
          ...(body.addTeams ? ['microsoft' as const] : []),
        ]))
        const explicitlyNoProvider = body.scholarcal_only
          && body.target_calendar_ids.length === 0
          && requestedProviders.length === 0
        destinationResolution = explicitlyNoProvider
          ? { calendars: [], warnings: [], mode: 'scholarcal_only' }
          : await resolveCalendarDestinations(supabase, user.id, {
            calendarIds: body.target_calendar_ids,
            providers: requestedProviders,
          })
        destinations = await createProviderReplicas(supabase, {
          userId: user.id,
          commandId,
          event,
          calendars: destinationResolution.calendars,
          timezone,
          color: body.color,
          attendees: body.attendees,
          reminderMinutes: reminderSchedule.flatMap((entry) => (
            'offset_minutes' in entry ? [entry.offset_minutes] : []
          )),
          addMeet: body.addMeet,
          addTeams: body.addTeams,
        })
      } catch (providerError) {
        providerOperationFailed = true
        destinationResolution.warnings.push(providerError instanceof Error ? providerError.message : 'Calendar provider write failed')
      }
    }

    if (STUDY_TRIGGER_KEYWORDS.test(body.title)) {
      await autoPlanStudyBlocksForCalendarEvent({
        db: supabase,
        userId: user.id,
        eventId: event.id,
        title: body.title,
        description: body.description ?? null,
        startTime: startTimeIso,
      }).catch((error) => {
        console.error('[events.post.autoPlan.error]', {
          eventId: event.id,
          userId: user.id,
          error: error instanceof Error ? error.message : 'Unknown error',
        })
      })
    }

    const requestedConferencing = body.addMeet || body.addTeams || body.addZoom
    const requestedConferenceDestination = destinations.find((destination) => (
      (body.addMeet && destination.provider === 'google')
      || (body.addTeams && destination.provider === 'microsoft')
    ))
    const conferencing = destinations.find((destination) => {
      if (body.addMeet) return destination.provider === 'google' && destination.conferencing?.type === 'meet'
      if (body.addTeams) return destination.provider === 'microsoft' && destination.conferencing?.type === 'teams'
      return false
    })?.conferencing ?? (body.addZoom ? await attachZoom(supabase, user.id, event) : requestedConferencing ? {
      type: body.addMeet ? 'meet' as const : 'teams' as const,
      conferenceLink: null,
      conferenceId: null,
      conferenceHostLink: null,
      conferenceMetadata: {},
      status: 'failed' as const,
      error: requestedConferenceDestination?.error
        ?? destinationResolution.warnings[0]
        ?? (body.addMeet
          ? 'No writable Google Calendar was available to create a Meet link.'
          : 'No writable Microsoft calendar was available to create a Teams link.'),
    } : defaultConferencing())
    if (requestedConferencing && conferencing.status === 'failed') providerOperationFailed = true

    const localWarnings = [
      ...(reminderError ? [`Reminder scheduling failed: ${reminderError}`] : []),
      ...(auditError ? [`Audit write failed: ${auditError.message}`] : []),
      ...(requestedConferencing && conferencing.status === 'failed' && conferencing.error
        ? [conferencing.error]
        : []),
    ]
    const receipt = {
      operation_id: commandId,
      event_id: event.id,
      version: event.version ?? 1,
      state: providerOperationFailed
        || Boolean(reminderError)
        || Boolean(auditError)
        || (destinationResolution.unsatisfiedDestinationCount ?? 0) > 0
        || destinations.length < destinationResolution.calendars.length
        || destinations.some((destination) => destination.state !== 'synced')
        ? 'partially_synced'
        : 'committed',
      availability_verification: availability.verified ? 'verified' : 'overridden',
      destination_mode: destinationResolution.mode,
      unsatisfied_destinations: destinationResolution.unsatisfiedDestinationCount ?? 0,
      destinations,
      reminders: {
        requested: reminderSchedule.length,
        state: reminderError ? 'failed' : reminderSchedule.length ? 'scheduled' : 'not_requested',
      },
      warnings: [...destinationResolution.warnings, ...localWarnings],
    }
    const { error: receiptError } = await persistEventReceipt(supabase, {
      user_id: user.id,
      user_event_id: event.id,
      idempotency_key: commandId,
      operation: 'create',
      status: receipt.state,
      receipt,
      updated_at: new Date().toISOString(),
    })
    if (receiptError) {
      receipt.warnings.push(`Receipt persistence failed: ${receiptError.message}`)
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: receiptError.message })
    }

    return NextResponse.json({
      success: true,
      data: conferencing.status !== 'success' || !conferencing.conferenceLink ? event : {
        ...event,
        conference_type: conferencing.type,
        conference_link: conferencing.conferenceLink,
        conference_id: conferencing.conferenceId,
        conference_host_link: conferencing.conferenceHostLink,
        conference_metadata: conferencing.conferenceMetadata,
      },
      conferencing,
      receipt,
      // Named rather than swallowed: the event was created and is on its home
      // calendar, but it is not where the person asked it to also appear.
      ...(sharedCalendarError ? { sharedCalendarError } : {}),
      message: `${destinations.length > 0 && destinations.every((destination) => destination.state === 'synced')
        ? `Created "${event.title}" in ScholarCal and synced it to ${destinations.map((destination) => destination.calendar_name).join(' and ')}.`
        : `Created "${event.title}" in ScholarCal.${destinationResolution.warnings.length ? ` ${destinationResolution.warnings.join(' ')}` : ''}`}${requestedConferencing
        ? conferencing.status === 'success' && conferencing.conferenceLink
          ? ` ${conferencing.type === 'meet' ? 'Google Meet' : conferencing.type === 'teams' ? 'Microsoft Teams' : 'Zoom'} link added.`
          : conferencing.status === 'pending'
            ? ` The ${conferencing.type === 'meet' ? 'Google Meet' : 'meeting'} link is still being generated.`
          : ` The event was saved without a meeting link: ${conferencing.error ?? 'the provider did not return a link.'}`
        : ''}`,
    })
  } catch (error: any) {
    if (claimedCommand) {
      await failEventCommand(claimedCommand.db, { userId: claimedCommand.userId,
        idempotencyKey: claimedCommand.idempotencyKey,
        error: error?.message || 'Internal server error',
      }).catch(() => undefined)
    }
    return NextResponse.json({ success: false, error: error.message || 'Internal server error' }, { status: 500 })
  }
}

export async function GET(request: Request) {
  try {
    const auth = await authenticateRequest(request, { apiKeyScope: 'agent:read' })
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { supabase: authenticatedSupabase, user } = auth
    const supabase = authenticatedSupabase as any

    const { searchParams } = new URL(request.url)
    const date = searchParams.get('date')
    const startDate = searchParams.get('startDate')
    const endDate = searchParams.get('endDate')

    const accessibleSharedCalendars = await listAccessibleSharedCalendars(supabase, user.id)
    const accessibleSharedIds = accessibleSharedCalendars.map((calendar) => calendar.id)
    const allowedSharedIds = searchParams.getAll('sharedCalendarIds[]').map((value) => value.trim()).filter((id) => accessibleSharedIds.includes(id))
    const includePersonal = !['0', 'false', 'no'].includes((searchParams.get('include_personal') ?? '').toLowerCase())

    let query = supabase
      .from('user_events')
      .select('*')
      .neq('status', 'canceled')
      .order('start_time', { ascending: true })

    // API-key auth runs on the service-role client, so RLS is not there to
    // scope this read: without an explicit owner filter an agent:read key
    // would list every user's events (API-001).
    if (auth.authMode === 'api_key') {
      const ownerScope = `and(user_id.eq.${user.id},shared_calendar_id.is.null)`
      query = query.or(accessibleSharedIds.length > 0
        ? `${ownerScope},shared_calendar_id.in.(${accessibleSharedIds.join(',')})`
        : ownerScope)
    }

    if (date) {
      const dayStart = new Date(date)
      const dayEnd = new Date(dayStart)
      dayEnd.setDate(dayEnd.getDate() + 1)
      query = query.gte('start_time', dayStart.toISOString()).lt('start_time', dayEnd.toISOString())
    } else if (startDate && endDate) {
      query = query.gte('start_time', new Date(startDate).toISOString()).lte('start_time', new Date(endDate).toISOString())
    }

    const { data, error } = await query
    if (error) {
      return NextResponse.json({ error: 'Failed to fetch events', details: error.message }, { status: 500 })
    }

    const filtered = (data ?? []).filter((event: any) => {
      if (!event.shared_calendar_id) return includePersonal
      if (allowedSharedIds.length > 0) return allowedSharedIds.includes(event.shared_calendar_id)
      return accessibleSharedIds.includes(event.shared_calendar_id)
    })

    return NextResponse.json(filtered)
  } catch (error: any) {
    return NextResponse.json({ error: 'Failed to fetch events', details: error.message || 'Unknown error' }, { status: 500 })
  }
}

// ── PATCH ─────────────────────────────────────────────────────────────────────
// Update optional metadata on an existing event (location, description,
// color, tags, reminders, recurrence, or core times/title).

export async function PATCH(request: Request) {
  let claimedCommand: { db: any; idempotencyKey: string; userId?: string } | null = null
  try {
    const auth = await authenticateRequest(request, { apiKeyScope: 'agent:write' })
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { supabase: authenticatedSupabase, user } = auth
    const supabase = authenticatedSupabase as any

    let rawBody: unknown
    try {
      rawBody = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    // An id from a generated occurrence of a series with no end ("every year")
    // names the stored event plus a date; the edit applies to the stored event.
    const occurrence = parseSeriesOccurrenceId((rawBody as { id?: unknown } | null)?.id)
    const parsed = patchSchema.safeParse(
      occurrence ? { ...(rawBody as Record<string, unknown>), id: occurrence.rootId } : rawBody,
    )
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      )
    }

    const {
      id, addMeet, addZoom, addTeams, target_providers, target_calendar_ids,
      availability_override, command_id, ...rest
    } = parsed.data
    const access = await getAccessibleEventForUser(supabase, user.id, id)
    if (!access.event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }
    if (!access.canWrite) {
      return NextResponse.json({ error: 'Forbidden', code: 'SHARED_CALENDAR_WRITE_FORBIDDEN' }, { status: 403 })
    }

    const existing = access.event as any
    if ([addZoom, addMeet, addTeams].filter(Boolean).length > 1) {
      return NextResponse.json({ error: 'Choose one video provider.' }, { status: 400 })
    }
    if ((addZoom || addMeet || addTeams) && (existing.shared_calendar_id || rest.shared_calendar_id)) {
      return NextResponse.json({ error: 'Choose a personal calendar to add a meeting.' }, { status: 400 })
    }
    const commandId = command_id ?? crypto.randomUUID()
    const timezone = await userTimezone(supabase, user.id)
    if (occurrence) {
      const { start_time: sentStart, end_time: sentEnd } = rest
      delete rest.start_time
      delete rest.end_time
      Object.assign(rest, rebaseOccurrenceEditOntoSeries({
        root: existing,
        occurrenceDate: occurrence.date,
        timezone,
        allDayAfterEdit: rest.all_day ?? Boolean(existing.all_day),
        submitted: {
          ...(sentStart !== undefined ? { start_time: sentStart } : {}),
          ...(sentEnd !== undefined ? { end_time: sentEnd } : {}),
        },
      }))
    }
    const claim = await claimEventCommand(supabase, {
      idempotencyKey: commandId,
      operation: 'update',
      expectedVersion: existing.version ?? null,
      ...(auth.authMode === 'api_key' ? { trustedUserId: user.id } : {}),
    })
    if (claim.state === 'in_progress') {
      return NextResponse.json({ code: 'COMMAND_IN_PROGRESS', error: 'This event update is already being processed.' }, { status: 409 })
    }
    if (claim.state === 'replayed') {
      const { data: replayedEvent } = await supabase.from('user_events').select('*').eq('id', id).eq('user_id', existing.user_id).maybeSingle()
      return NextResponse.json({
        success: true, data: replayedEvent, receipt: claim.receipt, idempotent: true,
        message: 'This event update was already completed; it was not applied twice.',
      })
    }
    if (!claim.compatibilityMode) claimedCommand = { db: supabase, idempotencyKey: commandId, userId: user.id }

    const proposedStart = rest.start_time ?? existing.start_time
    const proposedEnd = rest.end_time ?? existing.end_time
    if (new Date(proposedEnd) <= new Date(proposedStart)) {
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: 'End time must be after start time' })
      return NextResponse.json({ error: 'End time must be after start time' }, { status: 400 })
    }
    const scheduleChanged = (rest.start_time !== undefined && new Date(rest.start_time).getTime() !== new Date(existing.start_time).getTime())
      || (rest.end_time !== undefined && new Date(rest.end_time).getTime() !== new Date(existing.end_time).getTime())
      || (rest.all_day !== undefined && rest.all_day !== Boolean(existing.all_day))
    // All-day / multi-day events occupy no clock time — do not conflict-check them.
    const isAllDayUpdate = rest.all_day ?? existing.all_day ?? false
    let availabilityVerification: 'not_required' | 'verified' | 'overridden' = 'not_required'
    // Agent work occupies the destination calendar only. Its database trigger
    // checks that calendar, the recipient and the signed deadline on drag.
    const agentBlock = Boolean(existing.contract_id && existing.status === 'agent_job')
    if (scheduleChanged && !isAllDayUpdate && !agentBlock) {
      const availability = await checkLiveAvailability(supabase, user.id, {
        start: new Date(proposedStart), end: new Date(proposedEnd),
      })
      const externalConflicts = availability.conflicts.filter((conflict) => !(
        new Date(conflict.start).getTime() === new Date(existing.start_time).getTime()
        && new Date(conflict.end).getTime() === new Date(existing.end_time).getTime()
      ))
      const { data: localConflicts, error: conflictError } = await supabase.from('user_events')
        .select('id,title,start_time,end_time').eq('user_id', existing.user_id).neq('id', id)
        .in('status', ['proposed', 'tentative', 'confirmed', 'scheduled'])
        .lt('start_time', proposedEnd).gt('end_time', proposedStart)
      if (conflictError) throw new Error(conflictError.message)
      if ((externalConflicts.length > 0 || (localConflicts?.length ?? 0) > 0)
        && !availability_override) {
        if (claimedCommand) await failEventCommand(supabase, { userId: user.id,
          idempotencyKey: commandId,
          error: 'Schedule conflict',
        })
        return NextResponse.json({
          code: 'SCHEDULE_CONFLICT',
          error: 'That time conflicts with an existing busy window. Nothing was changed.',
          requires_override: true,
          conflicts: [...(localConflicts ?? []), ...externalConflicts],
          availability,
        }, { status: 409 })
      }
      availabilityVerification = availability_override ? 'overridden' : availability.verified ? 'verified' : 'overridden'
    }

    // Build the update payload — only include fields that were provided
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const payload: Record<string, any> = {}
    if (rest.title !== undefined) payload.title = rest.title
    if (rest.description !== undefined) payload.description = rest.description
    if (rest.location !== undefined) payload.location = rest.location
    if (rest.color !== undefined) payload.color = rest.color
    if (rest.tags !== undefined) payload.tags = rest.tags
    if (rest.reminder_schedule !== undefined) payload.reminder_schedule = rest.reminder_schedule
    if (rest.shared_calendar_id !== undefined) payload.shared_calendar_id = rest.shared_calendar_id
    if (rest.recurrence_rule !== undefined) payload.recurrence_rule = rest.recurrence_rule
    if (rest.recurrence_rule !== undefined) payload.is_recurring = Boolean(rest.recurrence_rule)
    if (rest.all_day !== undefined) payload.all_day = rest.all_day
    if (rest.start_time !== undefined) payload.start_time = rest.start_time
    if (rest.end_time !== undefined) payload.end_time = rest.end_time
    if (rest.completed !== undefined) payload.status = rest.completed ? 'completed' : 'scheduled'

    if (Object.keys(payload).length === 0 && !addMeet && !addTeams && !addZoom
      && target_providers.length === 0 && target_calendar_ids.length === 0) {
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: 'No fields to update' })
      return NextResponse.json({ error: 'No fields to update' }, { status: 400 })
    }

    if (rest.shared_calendar_id) {
      const targetAccess = await canWriteToSharedCalendar(supabase, user.id, rest.shared_calendar_id)
      if (!targetAccess.allowed) {
        if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: 'Shared calendar write forbidden' })
        return NextResponse.json({ error: 'Forbidden', code: 'SHARED_CALENDAR_WRITE_FORBIDDEN' }, { status: 403 })
      }
    }

    const expectedVersion = Number(existing.version ?? 1)
    payload.version = expectedVersion + 1
    payload.last_command_id = commandId
    payload.availability_verification = availabilityVerification

    const { data: updated, error: updateError } = await supabase
      .from('user_events')
      .update(payload)
      .eq('id', id)
      .eq('user_id', access.event.user_id)
      .eq('version', expectedVersion)
      .select('*')
      .maybeSingle()

    if (updateError) {
      console.error('[api/events PATCH] update failed', {
        code: updateError.code,
        message: updateError.message,
        details: updateError.details,
        hint: updateError.hint,
        eventId: id,
        userId: user.id,
      })
      const notFound = updateError.code === 'PGRST116'
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: updateError.message ?? 'Update failed' })
      if (agentBlock && ['INVALID_SCHEDULE', 'SCHEDULE_CONFLICT'].includes(updateError.message)) {
        return NextResponse.json({
          code: updateError.message,
          error: updateError.message === 'SCHEDULE_CONFLICT' ? 'That calendar is busy.' : 'Choose a valid block before the contract deadline.',
        }, { status: 409 })
      }
      return NextResponse.json(
        { error: notFound ? 'Event not found' : (updateError.message ?? 'Update failed') },
        { status: notFound ? 404 : 500 }
      )
    }

    if (!updated) {
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: 'EVENT_VERSION_CONFLICT' })
      return NextResponse.json({ error: 'Event changed in another session. Reload and try again.', code: 'EVENT_VERSION_CONFLICT' }, { status: 409 })
    }

    // ORG-006: when someone other than the assigner moves an assigned event,
    // the assigner gets one in-app notice. Best-effort: never fails the move.
    // The public PATCH (agents, MCP update_event) delegates here, so it is covered too.
    await noticeAssignedEventMove({ previous: existing, updated, movedBy: user.id })

    // Study blocks also have a task-side time range. Keep it aligned when the
    // user moves a generated session from the regular calendar editor.
    let taskBlockError: string | null = null
    if (scheduleChanged && updated.kind === 'task_block') {
      try {
        const { error } = await supabase.from('task_blocks').update({
          start_time: updated.start_time,
          end_time: updated.end_time,
          updated_at: new Date().toISOString(),
        }).eq('user_event_id', updated.id).eq('user_id', updated.user_id)
        if (error) taskBlockError = error.message
      } catch (error) {
        taskBlockError = error instanceof Error ? error.message : 'Study block sync failed'
      }
    }

    const updatedFields = Object.keys(payload)
    const completionChanged = rest.completed !== undefined

    // Best-effort audit
    const { error: auditError } = await supabase.from('audit_events').insert({
      user_id: user.id,
      entity_type: 'user_event',
      entity_id: updated.id,
      event_type: completionChanged
        ? (rest.completed ? 'EVENT_COMPLETED' : 'EVENT_REOPENED')
        : 'EVENT_METADATA_UPDATED',
      actor_type: 'user',
      actor_id: user.id,
      payload: {
        updated_fields: updatedFields,
        completion_changed: completionChanged,
        source: 'api/events PATCH',
      },
    })

    const shouldSyncReminders = completionChanged
      || rest.title !== undefined
      || rest.start_time !== undefined
      || rest.end_time !== undefined
      || rest.all_day !== undefined
      || rest.reminder_schedule !== undefined
      // REM-013: a calendar move can create or remove a shared copy's personal twin.
      || rest.shared_calendar_id !== undefined

    let reminderError: string | null = null
    if (shouldSyncReminders) {
      await syncEventReminderQueue({
        db: supabase,
        event: updated,
        // REM-013: restore a shared twin left behind at the old title/time.
        previous: { title: existing.title, start_time: existing.start_time, shared_calendar_id: existing.shared_calendar_id ?? null },
      }).catch((error) => {
        reminderError = error instanceof Error ? error.message : 'Unknown reminder sync failure'
        console.error('[events.patch.reminderSync.error]', {
          eventId: updated.id,
          userId: user.id,
          error: reminderError,
        })
      })
    }

    const reminderMinutes = normalizeReminderSchedule(updated.reminder_schedule).flatMap((entry) => (
      'offset_minutes' in entry ? [entry.offset_minutes] : []
    ))
    const destinationWarnings: string[] = []
    let providerOperationFailed = false
    let expectedNewDestinations = 0
    let destinations = await propagateProviderReplicaMutation(supabase, {
      userId: user.id,
      commandId,
      operation: 'update',
      event: updated,
      timezone,
      color: updated.color,
      reminderMinutes,
      addMeet,
      addTeams,
    }).catch((providerError) => {
      destinationWarnings.push(providerError instanceof Error ? providerError.message : 'Provider update failed')
      providerOperationFailed = true
      return []
    })

    if (target_providers.length > 0 || target_calendar_ids.length > 0 || addMeet || addTeams) {
      const requestedProviders = Array.from(new Set([
        ...target_providers,
        ...(addMeet ? ['google' as const] : []),
        ...(addTeams ? ['microsoft' as const] : []),
      ]))
      const resolution = await resolveCalendarDestinations(supabase, user.id, {
        calendarIds: target_calendar_ids,
        providers: requestedProviders,
      }).catch((providerError) => {
        providerOperationFailed = true
        return {
          calendars: [],
          mode: target_calendar_ids.length > 0
            ? 'explicit_calendars' as const
            : requestedProviders.length > 0
              ? 'explicit_providers' as const
              : 'scholarcal_only' as const,
          warnings: [providerError instanceof Error ? providerError.message : 'Destination resolution failed'],
          unsatisfiedDestinationCount: requestedProviders.length > 0
            ? requestedProviders.length
            : target_calendar_ids.length,
        }
      })
      if ((resolution.unsatisfiedDestinationCount ?? 0) > 0) providerOperationFailed = true
      destinationWarnings.push(...resolution.warnings)
      const existingCalendarIds = new Set(destinations.map((destination) => destination.calendar_id))
      expectedNewDestinations = resolution.calendars.filter((calendar) => !existingCalendarIds.has(calendar.id)).length
      const createdDestinations = await createProviderReplicas(supabase, {
        userId: user.id,
        commandId,
        event: updated,
        calendars: resolution.calendars.filter((calendar) => !existingCalendarIds.has(calendar.id)),
        timezone,
        color: updated.color,
        reminderMinutes,
        addMeet,
        addTeams,
      }).catch((providerError) => {
        destinationWarnings.push(providerError instanceof Error ? providerError.message : 'Provider create failed')
        providerOperationFailed = true
        return []
      })
      destinations = [...destinations, ...createdDestinations]
    }

    const requestedType = addMeet ? 'meet' : addTeams ? 'teams' : null
    const conferencing = addZoom ? await attachZoom(supabase, user.id, updated)
      : destinations.find(d => requestedType ? d.conferencing?.type === requestedType : d.conferencing)?.conferencing
        ?? (requestedType ? {
          ...defaultConferencing(), type: requestedType, status: 'failed' as const,
          error: destinationWarnings[0] ?? 'No writable calendar returned a link.',
        } : defaultConferencing())
    if (conferencing.status === 'failed') providerOperationFailed = true
    const localWarnings = [
      ...(reminderError ? [`Reminder scheduling failed: ${reminderError}`] : []),
      ...(taskBlockError ? [`Study block synchronization failed: ${taskBlockError}`] : []),
      ...(auditError ? [`Audit write failed: ${auditError.message}`] : []),
    ]
    const receipt = {
      operation_id: commandId,
      event_id: updated.id,
      version: updated.version ?? expectedVersion + 1,
      state: providerOperationFailed
        || Boolean(reminderError)
        || Boolean(taskBlockError)
        || Boolean(auditError)
        || destinations.length < expectedNewDestinations
        || destinations.some((destination) => destination.state !== 'synced')
        ? 'partially_synced'
        : 'committed',
      availability_verification: availabilityVerification,
      destinations,
      reminders: {
        requested: normalizeReminderSchedule(updated.reminder_schedule).length,
        state: reminderError ? 'failed' : 'synchronized',
      },
      warnings: [...destinationWarnings, ...localWarnings],
    }
    const { error: receiptError } = await persistEventReceipt(supabase, {
      user_id: user.id, user_event_id: updated.id, idempotency_key: commandId,
      operation: 'update', status: receipt.state, receipt, updated_at: new Date().toISOString(),
    })
    if (receiptError) {
      receipt.warnings.push(`Receipt persistence failed: ${receiptError.message}`)
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: receiptError.message })
    }

    return NextResponse.json({
      success: true,
      data: conferencing.status === 'success' && conferencing.conferenceLink ? {
        ...updated, conference_type: conferencing.type, conference_link: conferencing.conferenceLink,
        conference_id: conferencing.conferenceId, conference_host_link: conferencing.conferenceHostLink,
        conference_metadata: conferencing.conferenceMetadata,
      } : updated,
      conferencing,
      receipt,
      message: `Updated "${updated.title}" in ScholarCal.${destinationWarnings.length ? ` ${destinationWarnings.join(' ')}` : ''}`,
    })
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Internal server error'
    if (claimedCommand) {
      await failEventCommand(claimedCommand.db, { userId: claimedCommand.userId, idempotencyKey: claimedCommand.idempotencyKey, error: msg }).catch(() => undefined)
    }
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  let claimedCommand: { db: any; idempotencyKey: string; userId?: string } | null = null
  try {
    const auth = await authenticateRequest(request, { apiKeyScope: 'agent:write' })
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const { supabase: authenticatedSupabase, user } = auth
    const supabase = authenticatedSupabase as any

    const { searchParams } = new URL(request.url)
    const requestedId = searchParams.get('id')
    // Removing any year of a series with no end removes the stored event, and so the whole series.
    const id = requestedId ? storedEventId(requestedId) : requestedId
    const commandId = searchParams.get('command_id') ?? crypto.randomUUID()

    if (!id) {
      return NextResponse.json({ error: 'Event ID is required' }, { status: 400 })
    }

    const access = await getAccessibleEventForUser(supabase, user.id, id)
    if (!access.event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }
    if (!access.canWrite) {
      return NextResponse.json({ error: 'Forbidden', code: 'SHARED_CALENDAR_WRITE_FORBIDDEN' }, { status: 403 })
    }

    const existing = access.event as any
    const claim = await claimEventCommand(supabase, {
      idempotencyKey: commandId,
      operation: 'cancel',
      expectedVersion: existing.version ?? null,
      ...(auth.authMode === 'api_key' ? { trustedUserId: user.id } : {}),
    })
    if (claim.state === 'in_progress') {
      return NextResponse.json({ code: 'COMMAND_IN_PROGRESS', error: 'This cancellation is already being processed.' }, { status: 409 })
    }
    if (claim.state === 'replayed') {
      return NextResponse.json({
        success: true, data: existing, receipt: claim.receipt, idempotent: true,
        message: 'This cancellation was already completed.',
      })
    }
    if (!claim.compatibilityMode) claimedCommand = { db: supabase, idempotencyKey: commandId, userId: user.id }

    const { data: event, error: updateError } = await supabase
      .from('user_events')
      .update({
        status: 'canceled',
        version: Number(existing.version ?? 1) + 1,
        last_command_id: commandId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('user_id', access.event.user_id)
      .eq('version', Number(existing.version ?? 1))
      .neq('status', 'canceled')
      .select('*')
      .single()

    const updateErrorMessage = String(updateError?.message ?? '').toLowerCase()
    const updateErrorCode = String(updateError?.code ?? '').trim().toUpperCase()

    const isNoRowUpdate =
      !event &&
      (
        updateErrorCode === 'PGRST116' ||
        updateErrorMessage.includes('no rows') ||
        updateErrorMessage.includes('0 rows') ||
        updateErrorMessage.includes('0 row') ||
        updateErrorMessage.includes('multiple (or no) rows returned')
      )

    if (!event && updateError && !isNoRowUpdate) {
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: updateError.message || 'Event not found' })
      return NextResponse.json({ error: updateError.message || 'Event not found' }, { status: 404 })
    }

    if (!event) {
      const { data: alreadyCanceled, error: alreadyCanceledError } = await supabase
        .from('user_events')
        .select('*')
        .eq('id', id)
        .eq('user_id', access.event.user_id)
        .eq('status', 'canceled')
        .maybeSingle()

      if (alreadyCanceledError) {
        throw new Error(alreadyCanceledError.message || 'Failed to verify cancellation state')
      }

      if (alreadyCanceled) {
        await cancelRecurringOccurrences(
          supabase,
          access.event.user_id,
          alreadyCanceled,
          new Date().toISOString(),
        )
        const reminderQueue = await syncEventReminderQueue({
          db: supabase,
          event: alreadyCanceled,
        }).catch((error) => ({
          error: error instanceof Error ? error.message : 'Reminder invalidation failed',
        }))
        const timezone = await userTimezone(supabase, user.id)
        const destinations = await propagateProviderReplicaMutation(supabase, {
          userId: user.id, commandId, operation: 'cancel', event: alreadyCanceled, timezone,
        }).catch(() => [])
        const receipt = {
          operation_id: commandId, event_id: alreadyCanceled.id, version: alreadyCanceled.version ?? 1,
          state: destinations.some((destination) => destination.state !== 'synced') ? 'partially_synced' : 'committed',
          availability_verification: 'not_required', destinations,
          reminders: { state: 'canceled' }, warnings: [],
        }
        await persistEventReceipt(supabase, {
          user_id: user.id, user_event_id: alreadyCanceled.id, idempotency_key: commandId,
          operation: 'cancel', status: receipt.state, receipt, updated_at: new Date().toISOString(),
        })
        return NextResponse.json({ success: true, data: alreadyCanceled, idempotent: true, reminder_queue: reminderQueue, receipt })
      }

      const { data: currentEvent, error: currentEventError } = await supabase
        .from('user_events')
        .select('id,status,version')
        .eq('id', id)
        .eq('user_id', access.event.user_id)
        .maybeSingle()
      if (currentEventError) throw new Error(currentEventError.message || 'Failed to verify event version')
      if (currentEvent) {
        if (claimedCommand) {
          await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: 'EVENT_VERSION_CONFLICT' })
        }
        return NextResponse.json({
          error: 'Event changed in another session. Reload and try again.',
          code: 'EVENT_VERSION_CONFLICT',
        }, { status: 409 })
      }

      return NextResponse.json({ error: 'Event not found' }, { status: 404 })
    }

    await cancelRecurringOccurrences(
      supabase,
      access.event.user_id,
      event,
      new Date().toISOString(),
    )

    await supabase.from('audit_events').insert({
      user_id: user.id,
      entity_type: 'user_event',
      entity_id: event.id,
      event_type: 'EVENT_CANCELED',
      actor_type: 'user',
      actor_id: user.id,
      payload: { source: 'api/events' },
    })

    // The database trigger cancels obsolete jobs in the same transaction. This
    // explicit sync also protects deployments during the additive migration
    // rollout and returns observable invalidation state to callers.
    const reminderQueue = await syncEventReminderQueue({
      db: supabase,
      event,
    }).catch((error) => ({
      error: error instanceof Error ? error.message : 'Reminder invalidation failed',
    }))

    const timezone = await userTimezone(supabase, user.id)
    const destinationWarnings: string[] = []
    const destinations = await propagateProviderReplicaMutation(supabase, {
      userId: user.id,
      commandId,
      operation: 'cancel',
      event,
      timezone,
    }).catch((providerError) => {
      destinationWarnings.push(providerError instanceof Error ? providerError.message : 'Provider cancellation failed')
      return []
    })
    const receipt = {
      operation_id: commandId,
      event_id: event.id,
      version: event.version ?? Number(existing.version ?? 1) + 1,
      state: destinations.some((destination) => destination.state !== 'synced') ? 'partially_synced' : 'committed',
      availability_verification: 'not_required',
      destinations,
      reminders: { state: 'canceled' },
      warnings: destinationWarnings,
    }
    const { error: receiptError } = await persistEventReceipt(supabase, {
      user_id: user.id, user_event_id: event.id, idempotency_key: commandId,
      operation: 'cancel', status: receipt.state, receipt, updated_at: new Date().toISOString(),
    })
    if (receiptError) {
      receipt.warnings.push(`Receipt persistence failed: ${receiptError.message}`)
      if (claimedCommand) await failEventCommand(supabase, { userId: user.id, idempotencyKey: commandId, error: receiptError.message })
    }

    return NextResponse.json({
      success: true,
      data: event,
      reminder_queue: reminderQueue,
      receipt,
      message: `Canceled "${event.title ?? 'event'}" in ScholarCal.${destinationWarnings.length ? ` ${destinationWarnings.join(' ')}` : ''}`,
    })
  } catch (error: any) {
    if (claimedCommand) {
      await failEventCommand(claimedCommand.db, { userId: claimedCommand.userId,
        idempotencyKey: claimedCommand.idempotencyKey,
        error: error.message || 'Failed to cancel event',
      }).catch(() => undefined)
    }
    return NextResponse.json({ error: 'Failed to cancel event', details: error.message }, { status: 500 })
  }
}
