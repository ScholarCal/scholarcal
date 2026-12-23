import { NextResponse } from 'next/server'
import { z } from 'zod'
import { runAsAgent } from '@/lib/integrations/googleMcp/origin'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  createScheduleIntentSchema,
  type CreateScheduleIntent,
  type UpdateScheduleIntent,
} from '@/lib/scheduling/schema'
import { parseScheduleIntent, validateIntentTimes } from '@/lib/scheduling/validate'
import { updatedEventSpan } from '@/lib/scheduling/updatedEventSpan'
import { commitEvent } from '@/lib/scheduling/commitEvent'
import { applyMeetingLinkFlags, requestedConferencingType } from '@/lib/scheduling/conferencingIntent'
import { AssistantReminderPolicy } from '@/lib/assistant/AssistantReminderPolicy'
import { normalizeReminderSchedule, syncEventReminderQueue } from '@/lib/notifications/reminderQueue'
import {
  claimEventCommand,
  failEventCommand,
  findCompletedEventCommand,
  type EventCommandClaim,
} from '@/lib/scheduling/eventCommands'
import { expandCoreRecurrence } from '@/lib/scheduling/recurrence'
import { checkLiveAvailability, type LiveAvailabilityResult } from '@/lib/scheduling/liveAvailability'
import {
  createProviderReplicas,
  propagateProviderReplicaMutation,
  resolveCalendarDestinations,
  type DestinationOutcome,
} from '@/lib/scheduling/providerDestinations'
import { resolveWritableCalendarDestination } from '@/lib/sharedCalendars/destination'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({
  intent: z.unknown(),
  force: z.boolean().optional().default(false),
  availability_override: z.boolean().optional().default(false),
  command_id: z.string().uuid().optional(),
})

type ExistingEvent = {
  id: string
  title: string
  description: string | null
  location: string | null
  color: string | null
  tags: string[] | null
  reminder_schedule: unknown
  start_time: string
  end_time: string
  status: string
  all_day: boolean | null
  recurrence_rule: string | null
  is_recurring: boolean | null
  shared_calendar_id: string | null
  version: number | null
}

function localDateTime(iso: string, timezone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

function reminderOffsets(value: unknown): number[] {
  let parsed = value
  if (typeof parsed === 'string') {
    try { parsed = JSON.parse(parsed) } catch { return [] }
  }
  if (!Array.isArray(parsed)) return []
  return parsed.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const minutes = Number((item as { offset_minutes?: unknown }).offset_minutes)
    return Number.isInteger(minutes) && minutes >= 0 ? [minutes] : []
  })
}

function reminderLocalTimes(value: unknown): string[] {
  return normalizeReminderSchedule(value as never).flatMap((entry) => (
    'local_time' in entry && entry.day_relation === 'event_day' ? [entry.local_time] : []
  ))
}

async function timezoneForUser(supabase: any, userId: string): Promise<string> {
  const { data } = await supabase.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
  return typeof data?.timezone === 'string' && data.timezone ? data.timezone : 'America/New_York'
}

async function verifyWindows(
  supabase: any,
  userId: string,
  windows: Array<{ start_time: string; end_time: string }>,
  options?: { ignoreExactWindow?: { start_time: string; end_time: string } },
): Promise<{ verified: boolean; conflicts: LiveAvailabilityResult['conflicts']; checks: LiveAvailabilityResult[] }> {
  const checks: LiveAvailabilityResult[] = []
  for (const window of windows) {
    const check = await checkLiveAvailability(supabase, userId, {
      start: new Date(window.start_time), end: new Date(window.end_time),
    })
    if (options?.ignoreExactWindow) {
      check.conflicts = check.conflicts.filter((conflict) => !(
        conflict.start === options.ignoreExactWindow!.start_time
        && conflict.end === options.ignoreExactWindow!.end_time
      ))
      check.available = check.verified && check.conflicts.length === 0
    }
    checks.push(check)
  }
  return {
    verified: checks.every((check) => check.verified),
    conflicts: checks.flatMap((check) => check.conflicts),
    checks,
  }
}

function receiptState(
  destinations: DestinationOutcome[],
  options?: { expectedDestinations?: number; localFailure?: boolean },
): 'committed' | 'partially_synced' {
  return options?.localFailure
    || destinations.some((destination) => destination.state !== 'synced')
    || destinations.length < (options?.expectedDestinations ?? 0)
    ? 'partially_synced'
    : 'committed'
}

function providerDisplayName(provider: DestinationOutcome['provider']): string {
  return provider === 'microsoft' ? 'Microsoft' : 'Google'
}

function destinationStatusWarning(destination: DestinationOutcome): string | null {
  if (destination.state === 'synced') return null
  const target = `${destination.calendar_name} (${providerDisplayName(destination.provider)})`
  const detail = destination.error ? ` Reason: ${destination.error}` : ''
  return destination.state === 'pending_retry'
    ? `Sync to ${target} is pending retry.${detail}`
    : `Sync to ${target} failed.${detail}`
}

function uniqueWarnings(warnings: string[]): string[] {
  return Array.from(new Set(warnings.map((warning) => warning.trim()).filter(Boolean)))
}

function confirmationAssistantMessage(input: {
  operation: 'create' | 'update'
  title: string
  destinations: DestinationOutcome[]
  warnings: string[]
  remindNext?: boolean
}): string {
  const action = input.operation === 'update' ? 'Updated' : 'Created'
  const syncedNames = Array.from(new Set(input.destinations
    .filter((destination) => destination.state === 'synced')
    .map((destination) => destination.calendar_name)))
  return [
    `${action} "${input.title}" in ScholarCal.`,
    syncedNames.length > 0 ? `Synced to ${syncedNames.join(' and ')}.` : '',
    ...input.warnings,
    input.remindNext ? 'Want a reminder?' : '',
  ].filter(Boolean).join(' ')
}

/** A validation failure as sentences, not the raw JSON issue list the chat used to show. */
function confirmationErrorMessage(error: unknown): string {
  if (error instanceof z.ZodError) return uniqueWarnings(error.issues.map((issue) => issue.message)).join(' ')
  return error instanceof Error ? error.message : 'Failed to confirm schedule'
}

async function storeCommandReceipt(supabase: any, input: {
  userId: string
  eventId: string
  commandId: string
  operation: 'create' | 'update' | 'cancel'
  receipt: Record<string, unknown>
}) {
  const { error } = await supabase.from('event_commands').upsert({
    user_id: input.userId,
    user_event_id: input.eventId,
    idempotency_key: input.commandId,
    operation: input.operation,
    status: input.receipt.state,
    receipt: input.receipt,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id,idempotency_key' })
  if (error) throw new Error(`Failed to store scheduling receipt: ${error.message}`)
}

function replayedCommandResponse(claim: Extract<EventCommandClaim, { state: 'replayed' }>, event: unknown) {
  return NextResponse.json({
    stage: 'confirmed',
    event,
    receipt: claim.receipt,
    idempotent: true,
    message: 'This scheduling command was already completed; no duplicate event was created.',
  })
}

function createIntentFromUpdate(existing: ExistingEvent, update: UpdateScheduleIntent, timezone: string): CreateScheduleIntent {
  const start = localDateTime(existing.start_time, timezone)
  const end = localDateTime(existing.end_time, timezone)
  const inclusiveExistingEndDate = (() => {
    if (!existing.all_day) return end.date
    const value = new Date(`${end.date}T12:00:00Z`)
    value.setUTCDate(value.getUTCDate() - 1)
    return value.toISOString().slice(0, 10)
  })()
  const span = updatedEventSpan({
    date: start.date,
    end_date: inclusiveExistingEndDate,
    start_time: existing.all_day ? '00:00' : start.time,
    end_time: existing.all_day ? '00:00' : end.time,
    all_day: existing.all_day === true,
  }, update.event)
  return createScheduleIntentSchema.parse({
    action: 'create',
    addMeet: update.addMeet,
    addZoom: update.addZoom,
    addTeams: update.addTeams,
    event: {
      id: existing.id,
      title: update.event.title ?? existing.title,
      ...span,
      description: update.event.description !== undefined ? update.event.description : existing.description,
      location: update.event.location !== undefined ? update.event.location : existing.location,
      color: update.event.color !== undefined ? update.event.color : existing.color,
      tags: update.event.tags ?? existing.tags ?? [],
      participants: update.event.participants ?? [],
      reminder_minutes: update.event.reminder_minutes ?? reminderOffsets(existing.reminder_schedule),
      reminder_local_times: update.event.reminder_local_times ?? reminderLocalTimes(existing.reminder_schedule),
      all_day: update.event.all_day ?? existing.all_day ?? false,
      recurrence_rule: update.event.recurrence_rule !== undefined
        ? update.event.recurrence_rule
        : existing.recurrence_rule,
      shared_calendar_id: existing.shared_calendar_id,
      target_providers: update.event.target_providers ?? [],
      target_calendar_ids: update.event.target_calendar_ids ?? [],
      meeting_link: update.event.meeting_link,
    },
  })
}

export async function POST(request: Request) {
  try {
    const auth = await authenticateRequest(request, { apiKeyScope: 'agent:write' })
    if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const confirm = () => confirmSchedule(request, auth)
    return await (auth.authMode === 'api_key' ? runAsAgent('public_api_agent', confirm) : confirm())
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Failed to confirm schedule' }, { status: 400 })
  }
}

async function confirmSchedule(request: Request, auth: NonNullable<Awaited<ReturnType<typeof authenticateRequest>>>) {
  let claimedCommand: { db: any; idempotencyKey: string } | null = null
  try {
    const { supabase, user } = auth
    const parsedBody = bodySchema.safeParse(await request.json().catch(() => null))
    if (!parsedBody.success) return NextResponse.json({ error: 'Invalid confirmation request' }, { status: 400 })

    const intent = applyMeetingLinkFlags(parseScheduleIntent(parsedBody.data.intent))
    if (requestedConferencingType(intent) === 'zoom') {
      const message = 'Zoom meeting creation is still in progress. Nothing was changed; use Google Meet or Microsoft Teams for now.'
      return NextResponse.json({
        stage: 'conferencing_unavailable',
        code: 'ZOOM_MEETING_CREATION_IN_PROGRESS',
        error: message,
      }, { status: 409 })
    }
    const commandId = parsedBody.data.command_id ?? crypto.randomUUID()
    const timezone = await timezoneForUser(supabase as any, user.id)

    // A completed receipt is authoritative. Check it before availability or
    // provider reads so retries remain safe during an upstream outage.
    const completedCommand = await findCompletedEventCommand(supabase, {
      idempotencyKey: commandId,
      operation: intent.action,
    })
    if (completedCommand) return replayedCommandResponse(completedCommand, null)

    if (intent.action === 'cancel') {
      const { data, error } = await (supabase as any).from('user_events')
        .select('id,title,description,location,color,tags,reminder_schedule,start_time,end_time,status,all_day,recurrence_rule,is_recurring,shared_calendar_id,version')
        .eq('id', intent.event.id).eq('user_id', user.id).maybeSingle()
      if (error || !data) return NextResponse.json({ error: error?.message ?? 'Event not found' }, { status: 404 })
      const event = data as ExistingEvent
      const claim = await claimEventCommand(supabase, {
        idempotencyKey: commandId,
        operation: 'cancel',
        expectedVersion: event.version,
      })
      if (claim.state === 'in_progress') {
        return NextResponse.json({ code: 'COMMAND_IN_PROGRESS', error: 'This cancellation is already being processed.' }, { status: 409 })
      }
      if (claim.state === 'replayed') return replayedCommandResponse(claim, event)
      if (!claim.compatibilityMode) claimedCommand = { db: supabase, idempotencyKey: commandId }
      const now = new Date().toISOString()
      const { data: childRows, error: childLookupError } = await (supabase as any).from('user_events')
        .select('id').eq('parent_event_id', event.id).eq('user_id', user.id)
      if (childLookupError) throw new Error(`Failed to load recurring occurrences: ${childLookupError.message}`)
      const childIds = Array.isArray(childRows)
        ? childRows.flatMap((row: { id?: unknown }) => typeof row.id === 'string' ? [row.id] : [])
        : []
      const { data: canceledRoot, error: cancelError } = await (supabase as any).from('user_events').update({
        status: 'canceled', version: (event.version ?? 1) + 1, last_command_id: commandId, updated_at: now,
      }).eq('id', event.id).eq('user_id', user.id).eq('version', event.version ?? 1)
        .select('id').maybeSingle()
      if (cancelError) return NextResponse.json({ error: cancelError.message }, { status: 500 })
      if (!canceledRoot) {
        if (claimedCommand) {
          await failEventCommand(supabase, { idempotencyKey: commandId, error: 'EVENT_VERSION_CONFLICT' })
        }
        return NextResponse.json({
          error: 'Event changed in another session. Reload and try again.',
          code: 'EVENT_VERSION_CONFLICT',
        }, { status: 409 })
      }
      const { error: childCancelError } = await (supabase as any).from('user_events')
        .update({ status: 'canceled', updated_at: now })
        .eq('parent_event_id', event.id).eq('user_id', user.id)
      if (childCancelError) throw new Error(`Failed to cancel recurring occurrences: ${childCancelError.message}`)

      const seriesEventIds = [event.id, ...childIds]
      // New reminder jobs are keyed by entity_id. The payload filter remains
      // as a rollout fallback for queues created before the reliability schema.
      await (supabase as any).from('notification_queue').update({
        status: 'canceled', last_error: 'Recurring event canceled', updated_at: now,
      }).eq('user_id', user.id).eq('entity_type', 'event').in('entity_id', seriesEventIds)
        .in('status', ['pending', 'retry', 'processing'])
      await (supabase as any).from('notification_queue').update({
        status: 'canceled', last_error: 'Event canceled', updated_at: now,
      }).eq('user_id', user.id).contains('payload', { event_id: event.id }).in('status', ['pending', 'retry', 'processing'])

      const cancelledEvent = { ...event, status: 'canceled' as const, version: (event.version ?? 1) + 1 }
      const destinations = event.shared_calendar_id
        ? []
        : await propagateProviderReplicaMutation(supabase, {
            userId: user.id, commandId, operation: 'cancel', event: cancelledEvent, timezone,
          }).catch((mutationError) => [{
            calendar_id: 'unknown', calendar_name: 'Connected calendar', provider: 'google' as const,
            state: 'pending_retry' as const, external_event_id: null, provider_link: null, warnings: [],
            error: mutationError instanceof Error ? mutationError.message : 'Provider cancellation failed',
          }])
      const receipt = {
        operation_id: commandId, event_id: event.id, version: cancelledEvent.version,
        state: receiptState(destinations), availability_verification: 'not_required', destinations,
        reminders: { state: 'cancelled' }, warnings: destinations.flatMap((destination) => destination.error ? [destination.error] : []),
      }
      await storeCommandReceipt(supabase as any, { userId: user.id, eventId: event.id, commandId, operation: 'cancel', receipt })
      await (supabase as any).from('audit_events').insert({
        user_id: user.id, entity_type: 'user_event', entity_id: event.id, event_type: 'cancel',
        actor_type: 'user', actor_id: user.id, payload: { command_id: commandId },
      })
      return NextResponse.json({
        stage: 'confirmed', event: cancelledEvent, receipt,
        message: destinations.every((destination) => destination.state === 'synced')
          ? `Cancelled "${event.title}" in ScholarCal and its connected calendars.`
          : `Cancelled "${event.title}" in ScholarCal. One or more calendar cancellations are pending retry.`,
      })
    }

    let createIntent: CreateScheduleIntent
    let existing: ExistingEvent | null = null
    let operation: 'create' | 'update' = intent.action
    if (intent.action === 'update') {
      const { data, error } = await (supabase as any).from('user_events')
        .select('id,title,description,location,color,tags,reminder_schedule,start_time,end_time,status,all_day,recurrence_rule,is_recurring,shared_calendar_id,version')
        .eq('id', intent.event.id).eq('user_id', user.id).maybeSingle()
      if (error || !data) return NextResponse.json({ error: error?.message ?? 'Event not found' }, { status: 404 })
      existing = data as ExistingEvent
      createIntent = createIntentFromUpdate(existing, intent, timezone)
    } else {
      createIntent = intent
    }

    const sharedCalendarId = createIntent.event.shared_calendar_id ?? null
    let scholarCalDestinationName = 'Personal'
    if (sharedCalendarId) {
      const destination = await resolveWritableCalendarDestination(supabase, user.id, sharedCalendarId)
      if (!destination.ok) {
        return NextResponse.json({
          error: destination.message,
          code: destination.code,
        }, { status: 403 })
      }
      scholarCalDestinationName = destination.destination.name
      if (requestedConferencingType(createIntent)) {
        return NextResponse.json({
          error: 'Shared ScholarCal events cannot create a Google Meet, Teams, or Zoom replica.',
          code: 'SHARED_CALENDAR_CONFERENCING_UNSUPPORTED',
        }, { status: 409 })
      }
    }

    const { start, end } = validateIntentTimes(createIntent, timezone)
    const occurrences = createIntent.event.recurrence_rule
      ? expandCoreRecurrence({
          firstDate: createIntent.event.date,
          startTime: createIntent.event.start_time ?? '00:00',
          endTime: createIntent.event.end_time ?? '00:00',
          timezone,
          allDay: createIntent.event.all_day,
          recurrenceRule: createIntent.event.recurrence_rule,
        })
      : [{ date: createIntent.event.date, start_time: start.toISOString(), end_time: end.toISOString(), all_day: createIntent.event.all_day }]
    const timeChanged = !existing || ['date', 'end_date', 'start_time', 'end_time', 'all_day', 'recurrence_rule']
      .some((field) => intent.action === 'update' && Object.prototype.hasOwnProperty.call(intent.event, field))
    let availabilityVerification: 'verified' | 'overridden' | 'not_required' = 'not_required'
    // All-day and multi-day spans do not reserve a clock slot. Checking a
    // month-long trip against provider busy time would make every trip conflict
    // with ordinary meetings and prevent the intended calendar representation.
    if (timeChanged && !sharedCalendarId && createIntent.event.all_day !== true) {
      const availability = await verifyWindows(supabase, user.id, occurrences, existing ? {
        ignoreExactWindow: { start_time: existing.start_time, end_time: existing.end_time },
      } : undefined)
      if (availability.conflicts.length > 0 && !parsedBody.data.force) {
        return NextResponse.json({ error: 'Schedule conflict detected', conflicts: availability.conflicts }, { status: 409 })
      }
      availabilityVerification = availability.verified ? 'verified' : 'overridden'
    }

    const reminderSchedule = new AssistantReminderPolicy().resolve(
      createIntent.event, timezone, existing?.reminder_schedule,
    )
    const childIds = existing?.is_recurring
      ? ((await (supabase as any).from('user_events').select('id').eq('parent_event_id', existing.id).eq('user_id', user.id)).data ?? []).map((row: { id: string }) => row.id)
      : []
    const claim = await claimEventCommand(supabase, {
      idempotencyKey: commandId,
      operation,
      expectedVersion: existing?.version ?? null,
    })
    if (claim.state === 'in_progress') {
      return NextResponse.json({ code: 'COMMAND_IN_PROGRESS', error: 'This scheduling command is already being processed.' }, { status: 409 })
    }
    if (claim.state === 'replayed') {
      let replayedEvent: unknown = existing
      if (!replayedEvent && claim.eventId) {
        const { data } = await (supabase as any).from('user_events').select('*')
          .eq('id', claim.eventId).eq('user_id', user.id).maybeSingle()
        replayedEvent = data
      }
      return replayedCommandResponse(claim, replayedEvent)
    }
    if (!claim.compatibilityMode) claimedCommand = { db: supabase, idempotencyKey: commandId }
    const committed = await commitEvent(supabase, {
      userId: user.id,
      eventId: existing?.id,
      expectedVersion: existing?.version ?? undefined,
      previousReminderKey: existing
        ? { title: existing.title, start_time: existing.start_time, shared_calendar_id: existing.shared_calendar_id ?? null }
        : undefined,
      title: createIntent.event.title,
      description: createIntent.event.description,
      location: createIntent.event.location,
      color: createIntent.event.color,
      tags: createIntent.event.tags,
      reminder_schedule: reminderSchedule,
      start_time: start.toISOString(),
      end_time: end.toISOString(),
      all_day: createIntent.event.all_day,
      recurrence_rule: createIntent.event.recurrence_rule,
      sharedCalendarId,
      occurrences: existing ? undefined : occurrences,
      commandId,
      timezone,
      availabilityVerification,
      source: 'ai',
      // Provider replica creation owns conferencing to avoid duplicate hidden
      // Google/Microsoft events.
      addMeet: false,
      addZoom: createIntent.addZoom,
      addTeams: false,
      force: parsedBody.data.force,
      excludeEventIds: childIds,
    })
    if (!committed.success && committed.conflict) {
      if (claimedCommand) await failEventCommand(claimedCommand.db, { idempotencyKey: commandId, error: 'Schedule conflict detected' })
      return NextResponse.json({ error: 'Schedule conflict detected', conflicts: committed.conflicts }, { status: 409 })
    }
    if (!committed.success) {
      if (claimedCommand) await failEventCommand(claimedCommand.db, { idempotencyKey: commandId, error: committed.error })
      return NextResponse.json({ error: 'Failed to commit event', details: committed.error }, { status: 500 })
    }

    if (existing && (existing.is_recurring || createIntent.event.recurrence_rule)) {
      await (supabase as any).from('user_events').delete().eq('parent_event_id', existing.id).eq('user_id', user.id)
      if (occurrences.length > 1) {
        const { data: recurrenceChildren, error: recurrenceInsertError } = await (supabase as any).from('user_events').insert(occurrences.slice(1).map((occurrence) => ({
          user_id: user.id, parent_event_id: existing.id, title: createIntent.event.title,
          description: createIntent.event.description ?? null, location: createIntent.event.location ?? null,
          color: createIntent.event.color ?? null, tags: createIntent.event.tags,
          reminder_schedule: reminderSchedule ?? committed.event.reminder_schedule,
          start_time: occurrence.start_time, end_time: occurrence.end_time,
          all_day: createIntent.event.all_day, is_recurring: false, recurrence_rule: null,
          shared_calendar_id: sharedCalendarId,
          status: 'confirmed', source: 'ai', availability_verification: availabilityVerification,
        }))).select('id,user_id,title,start_time,end_time,status,all_day,version,reminder_schedule')
        if (recurrenceInsertError) throw new Error(`Failed to rebuild recurrence: ${recurrenceInsertError.message}`)
        for (const child of recurrenceChildren ?? []) {
          await syncEventReminderQueue({
            db: supabase,
            event: { ...child, timezone },
          })
        }
      }
    }

    let destinations: DestinationOutcome[] = []
    const destinationWarnings: string[] = []
    let expectedDestinations = 0
    let providerOperationFailed = false
    let unsatisfiedDestinations = 0
    let existingReplicaLookupFailed = false
    if (!sharedCalendarId && operation === 'update') {
      destinations = await propagateProviderReplicaMutation(supabase, {
        userId: user.id, commandId, operation: 'update', event: committed.event, timezone,
        attendees: createIntent.event.participants.filter((participant) => participant.includes('@')),
        color: createIntent.event.color, reminderMinutes: createIntent.event.reminder_minutes,
        addMeet: createIntent.addMeet, addTeams: createIntent.addTeams,
      }).catch((error) => {
        destinationWarnings.push(error instanceof Error ? error.message : 'Provider update failed')
        destinationWarnings.push(
          'Existing provider replicas could not be verified. New external replica creation was skipped to avoid a duplicate.',
        )
        providerOperationFailed = true
        existingReplicaLookupFailed = true
        return []
      })
    }

    if (!sharedCalendarId && (operation === 'create'
      || createIntent.event.target_calendar_ids.length > 0
      || createIntent.event.target_providers.length > 0
      || createIntent.addMeet
      || createIntent.addTeams)) {
      const requestedProviders = Array.from(new Set([
        ...createIntent.event.target_providers,
        ...(createIntent.addMeet ? ['google' as const] : []),
        ...(createIntent.addTeams ? ['microsoft' as const] : []),
      ]))
      const resolution = await resolveCalendarDestinations(supabase, user.id, {
        calendarIds: createIntent.event.target_calendar_ids,
        providers: requestedProviders,
      }).catch((error) => {
        providerOperationFailed = true
        return {
          calendars: [],
          mode: createIntent.event.target_calendar_ids.length > 0
            ? 'explicit_calendars' as const
            : requestedProviders.length > 0
              ? 'explicit_providers' as const
              : 'scholarcal_only' as const,
          warnings: [error instanceof Error ? error.message : 'Destination resolution failed'],
          unsatisfiedDestinationCount: requestedProviders.length > 0
            ? requestedProviders.length
            : createIntent.event.target_calendar_ids.length,
        }
      })
      unsatisfiedDestinations += resolution.unsatisfiedDestinationCount ?? 0
      if (unsatisfiedDestinations > 0) providerOperationFailed = true
      destinationWarnings.push(...resolution.warnings)
      const existingCalendarIds = new Set(destinations.map((destination) => destination.calendar_id))
      const unresolvedCalendars = resolution.calendars.filter((calendar) => !existingCalendarIds.has(calendar.id))
      expectedDestinations += unresolvedCalendars.length
      if (existingReplicaLookupFailed) {
        destinationWarnings.push(...unresolvedCalendars.map((calendar) => (
          `Could not safely sync to ${calendar.name} (${providerDisplayName(calendar.provider)}) because existing provider replicas could not be verified. No new external event was created to avoid a duplicate.`
        )))
      } else {
        const newDestinations = await createProviderReplicas(supabase, {
          userId: user.id, commandId, event: committed.event,
          calendars: unresolvedCalendars, timezone,
          attendees: createIntent.event.participants.filter((participant) => participant.includes('@')),
          color: createIntent.event.color, reminderMinutes: createIntent.event.reminder_minutes,
          addMeet: createIntent.addMeet, addTeams: createIntent.addTeams,
        }).catch((error) => {
          destinationWarnings.push(error instanceof Error ? error.message : 'Provider create failed')
          providerOperationFailed = true
          return []
        })
        destinations.push(...newDestinations)
      }
    }

    const warnings = uniqueWarnings([
      ...destinationWarnings,
      ...destinations.flatMap((destination) => {
        const warning = destinationStatusWarning(destination)
        return warning ? [warning] : []
      }),
      ...(committed.reminderError ? [`Reminder scheduling failed: ${committed.reminderError}`] : []),
      ...(committed.auditError ? [`Audit write failed: ${committed.auditError}`] : []),
    ])
    const receipt = {
      operation_id: commandId, event_id: committed.eventId, version: committed.event.version ?? 1,
      state: receiptState(destinations, {
        expectedDestinations,
        localFailure: providerOperationFailed || Boolean(committed.reminderError) || Boolean(committed.auditError),
      }), availability_verification: availabilityVerification,
      scholarcal_calendar: {
        id: sharedCalendarId ?? 'personal',
        name: scholarCalDestinationName,
        kind: sharedCalendarId ? 'shared' : 'personal',
      },
      destinations,
      unsatisfied_destinations: unsatisfiedDestinations,
      reminders: {
        requested: reminderSchedule?.length ?? normalizeReminderSchedule(committed.event.reminder_schedule as never).length,
        state: committed.reminderError ? 'failed' : (reminderSchedule?.length ?? normalizeReminderSchedule(committed.event.reminder_schedule as never).length) ? 'scheduled' : 'not_requested',
      },
      recurrence: createIntent.event.recurrence_rule ? { rule: createIntent.event.recurrence_rule, occurrence_count: occurrences.length } : null,
      warnings,
    }
    await storeCommandReceipt(supabase as any, { userId: user.id, eventId: committed.eventId, commandId, operation, receipt })
    const assistantMessage = confirmationAssistantMessage({
      operation,
      title: createIntent.event.title,
      destinations,
      warnings,
      remindNext: createIntent.event.reminder_minutes.length === 0
        && createIntent.event.reminder_local_times.length === 0
        && operation === 'create',
    })
    return NextResponse.json({
      stage: 'confirmed', event: committed.event, receipt,
      assistant_message: assistantMessage,
      message: assistantMessage,
    })
  } catch (error: unknown) {
    const message = confirmationErrorMessage(error)
    if (claimedCommand) {
      await failEventCommand(claimedCommand.db, {
        idempotencyKey: claimedCommand.idempotencyKey,
        error: message,
      }).catch(() => undefined)
    }
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
