import {
  deleteEventFromGoogle,
  ensureFreshToken as ensureFreshGoogleToken,
  getGoogleConnection,
  pollMeetStatus,
  updateEventOnGoogle,
  writeEventToGoogle,
} from '@/lib/integrations/google'
import {
  deleteEventFromMicrosoft,
  ensureFreshToken as ensureFreshMicrosoftToken,
  getMicrosoftConnection,
  updateEventOnMicrosoft,
  writeEventToMicrosoft,
} from '@/lib/integrations/microsoft'
import {
  deleteEventFromCalDav,
  ensureFreshToken as ensureFreshCalDavToken,
  getCalDavConnection,
  updateEventOnCalDav,
  writeEventToCalDav,
} from '@/lib/integrations/caldav'
import { GoogleAgentConsentRequiredError, resolveGoogleAgentAccess } from '@/lib/integrations/googleMcp/access'
import { runAsAgent, type AgentFeature } from '@/lib/integrations/googleMcp/origin'
import { integrationErrorMessage } from '@/lib/integrations/errorMessage'
import { mapProviderMetadata } from '@/lib/integrations/providerMetadata'
import type { ConferencingResult } from '@/lib/integrations/types'

type Provider = 'google' | 'microsoft' | 'caldav'
type Operation = 'create' | 'update' | 'cancel'

export type ClaimedProviderOperation = {
  id: string
  user_id: string
  user_event_id: string
  event_replica_id: string | null
  external_calendar_row_id: string
  provider: Provider
  operation: Operation
  idempotency_key: string
  event_version: number
  payload: unknown
  attempts: number
}

type CalendarRow = {
  id: string
  connection_id: string
  external_id: string
  name: string
  is_read_only: boolean | null
  sync_enabled: boolean | null
  calendar_integrations: unknown
}

function record(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {}
}

function relation(value: unknown): Record<string, any> {
  if (Array.isArray(value)) return record(value[0])
  return record(value)
}

export function isRetryableProviderOperationError(error: unknown): boolean {
  const message = integrationErrorMessage(error).toUpperCase()
  return !(error instanceof GoogleAgentConsentRequiredError)
    && !/FORBIDDEN|PERMISSION|NOT_ACTIVE|CALENDAR_NOT_FOUND|RECURRENCE_UNSUPPORTED|EVENT_ID_MISSING|CALDAV_AUTH_EXPIRED|GOOGLE_MCP_CREATE_UNCONFIRMED/.test(message)
}

export function providerRetryDelayMs(attempts: number): number {
  return Math.min(60 * 60_000, 60_000 * (2 ** Math.max(0, attempts - 1)))
}

async function updateCanonicalConference(db: any, eventId: string, userId: string, conferencing?: ConferencingResult) {
  if (!conferencing || conferencing.type === 'none') return
  await db.from('user_events').update({
    conference_type: conferencing.type,
    conference_link: conferencing.conferenceLink,
    conference_id: conferencing.conferenceId,
    conference_host_link: conferencing.conferenceHostLink,
    conference_metadata: conferencing.conferenceMetadata,
    updated_at: new Date().toISOString(),
  }).eq('id', eventId).eq('user_id', userId)
}

async function loadOperationContext(db: any, operation: ClaimedProviderOperation) {
  const [{ data: event, error: eventError }, { data: calendar, error: calendarError }] = await Promise.all([
    db.from('user_events').select('*').eq('id', operation.user_event_id).eq('user_id', operation.user_id).maybeSingle(),
    db.from('external_calendars')
      .select('id,connection_id,external_id,name,is_read_only,sync_enabled,calendar_integrations!inner(provider,status)')
      .eq('id', operation.external_calendar_row_id).eq('user_id', operation.user_id).maybeSingle(),
  ])
  if (eventError || !event) throw new Error(`CANONICAL_EVENT_NOT_FOUND:${eventError?.message ?? ''}`)
  if (calendarError || !calendar) throw new Error(`CALENDAR_NOT_FOUND:${calendarError?.message ?? ''}`)
  const integration = relation(calendar.calendar_integrations)
  if (integration.provider !== operation.provider || integration.status !== 'active') throw new Error('CALENDAR_CONNECTION_NOT_ACTIVE')
  if (calendar.is_read_only || calendar.sync_enabled === false) throw new Error('CALENDAR_WRITE_FORBIDDEN')
  return { event, calendar: calendar as CalendarRow }
}

async function completeOperation(db: any, operationId: string) {
  const now = new Date().toISOString()
  await db.from('event_provider_operations').update({
    status: 'succeeded', completed_at: now, locked_at: null, locked_by: null,
    last_error: null, updated_at: now,
  }).eq('id', operationId)
}

async function cancelSupersededOperation(db: any, operationId: string, reason: string) {
  const now = new Date().toISOString()
  await db.from('event_provider_operations').update({
    status: 'cancelled', completed_at: now, locked_at: null, locked_by: null,
    last_error: reason, updated_at: now,
  }).eq('id', operationId)
}

async function finalizeCreatedReplica(db: any, input: {
  operation: ClaimedProviderOperation
  event: Record<string, any>
  calendar: CalendarRow
  externalEventId: string
  providerLink: string | null
  timezone: string
  conferencing?: ConferencingResult
  warnings: string[]
}) {
  const now = new Date().toISOString()
  const { data: externalEvent, error: externalError } = await db.from('external_events').upsert({
    user_id: input.operation.user_id,
    provider: input.operation.provider,
    external_calendar_id: input.calendar.external_id,
    external_event_id: input.externalEventId,
    source_type: 'event',
    title: input.event.title,
    description: input.event.description ?? null,
    location: input.event.location ?? null,
    start_time: input.event.start_time,
    end_time: input.event.end_time,
    all_day: input.event.all_day ?? false,
    timezone: input.timezone,
    status: input.event.status ?? 'confirmed',
    source_metadata: { providerLink: input.providerLink, createdBy: 'scholarcal-command-retry', operationId: input.operation.id },
    content_hash: '', last_seen_at: now, is_stale: false, updated_at: now,
  }, { onConflict: 'user_id,provider,external_calendar_id,external_event_id' }).select('id').single()
  if (externalError || !externalEvent) throw new Error(`PROVIDER_CACHE_WRITE_FAILED:${externalError?.message ?? ''}`)

  const { data: replica, error: replicaError } = await db.from('event_replicas').upsert({
    user_id: input.operation.user_id,
    user_event_id: input.operation.user_event_id,
    external_calendar_row_id: input.calendar.id,
    provider: input.operation.provider,
    external_calendar_id: input.calendar.external_id,
    external_event_id: input.externalEventId,
    provider_link: input.providerLink,
    state: 'synced', event_version: input.operation.event_version,
    warnings: input.warnings, last_error: null, last_attempt_at: now,
    synced_at: now, updated_at: now,
  }, { onConflict: 'user_event_id,external_calendar_row_id' }).select('id').single()
  if (replicaError || !replica) throw new Error(`REPLICA_WRITE_FAILED:${replicaError?.message ?? ''}`)

  await db.from('event_links').upsert({
    user_event_id: input.operation.user_event_id,
    external_event_id: externalEvent.id,
    link_type: 'mirror',
  }, { onConflict: 'user_event_id,external_event_id' })
  await db.from('event_provider_operations').update({ event_replica_id: replica.id }).eq('id', input.operation.id)
  await updateCanonicalConference(db, input.operation.user_event_id, input.operation.user_id, input.conferencing)
}

export async function executeClaimedProviderOperation(db: any, operation: ClaimedProviderOperation): Promise<'succeeded' | 'superseded'> {
  const { event, calendar } = await loadOperationContext(db, operation)
  if (Number(event.version ?? 1) !== operation.event_version) {
    await cancelSupersededOperation(db, operation.id, 'SUPERSEDED_EVENT_VERSION')
    return 'superseded'
  }
  if (operation.operation !== 'cancel' && ['canceled', 'completed'].includes(event.status)) {
    await cancelSupersededOperation(db, operation.id, 'EVENT_INACTIVE')
    return 'superseded'
  }

  const wrapper = record(operation.payload)
  const eventPayload = operation.operation === 'create' ? wrapper : record(wrapper.event)
  const timezone = String(wrapper.timezone ?? eventPayload.timezone ?? 'UTC')
  const attendees = Array.isArray(wrapper.attendees) ? wrapper.attendees.filter((value): value is string => typeof value === 'string') : []
  const reminderMinutes = Array.isArray(wrapper.reminder_minutes)
    ? wrapper.reminder_minutes.map(Number).filter((value) => Number.isInteger(value) && value >= 0)
    : []
  const metadata = mapProviderMetadata({
    provider: operation.provider,
    color: typeof wrapper.color === 'string' ? wrapper.color : event.color,
    reminderMinutes,
  })

  if (operation.operation === 'create') {
    let externalEventId = typeof wrapper.external_event_id === 'string' ? wrapper.external_event_id : ''
    let providerLink = typeof wrapper.provider_link === 'string' ? wrapper.provider_link : null
    let conferencing = wrapper.conferencing as ConferencingResult | undefined
    if (!externalEventId && operation.provider === 'google') {
      const agentFeature = wrapper.google_agent_feature as AgentFeature | undefined
      const access = agentFeature
        ? await runAsAgent(agentFeature, () => resolveGoogleAgentAccess(operation.user_id))
        : null
      if (wrapper.google_mcp_only && access?.via === 'mcp') {
        const existing = await access.calendar.findCreatedEvent(calendar.external_id, {
          title: event.title, startTime: event.start_time, endTime: event.end_time,
          allDay: event.all_day ?? false, timezone, addMeet: wrapper.add_meet === true,
        })
        if (existing) {
          externalEventId = existing.googleEventId
          providerLink = existing.htmlLink ?? null
          conferencing = existing.conferencing
        }
      }
      // The ordinary client's deterministic ID cannot deduplicate an MCP write.
      if (!externalEventId && (wrapper.google_mcp_only || access?.via === 'mcp')) {
        throw new Error('GOOGLE_MCP_CREATE_UNCONFIRMED')
      }
    }
    if (!externalEventId && operation.provider === 'google') {
      const connection = await getGoogleConnection(db, operation.user_id)
      if (!connection || connection.id !== calendar.connection_id) throw new Error('GOOGLE_CONNECTION_NOT_ACTIVE')
      const fresh = await ensureFreshGoogleToken(db, connection)
      const result = await writeEventToGoogle(fresh, calendar.external_id, {
        title: event.title, description: event.description, location: event.location,
        startTime: event.start_time, endTime: event.end_time, allDay: event.all_day ?? false,
        timezone, attendees, reminderMinutes: metadata.reminderMinutes, colorId: metadata.googleColorId,
        recurrenceRule: event.recurrence_rule, addMeet: wrapper.add_meet === true,
        idempotencyKey: operation.idempotency_key,
      })
      externalEventId = result.googleEventId
      providerLink = result.htmlLink ?? null
      conferencing = result.conferencing
      if (conferencing.status === 'pending' && wrapper.add_meet === true) {
        conferencing = await pollMeetStatus(fresh, calendar.external_id, externalEventId, 3, 800)
      }
    } else if (!externalEventId) {
      const connection = await getMicrosoftConnection(db, operation.user_id)
      if (!connection || connection.id !== calendar.connection_id) throw new Error('MICROSOFT_CONNECTION_NOT_ACTIVE')
      const fresh = await ensureFreshMicrosoftToken(db, connection)
      const result = await writeEventToMicrosoft(fresh, calendar.external_id, {
        title: event.title, description: event.description, location: event.location,
        startTime: event.start_time, endTime: event.end_time, allDay: event.all_day ?? false,
        timezone, attendees, reminderMinutes: metadata.reminderMinutes.slice(0, 1),
        category: metadata.microsoftCategory, recurrenceRule: event.recurrence_rule,
        addTeams: wrapper.add_teams === true,
        idempotencyKey: operation.idempotency_key,
      })
      externalEventId = result.microsoftEventId
      providerLink = result.webLink ?? null
      conferencing = result.conferencing
    }
    await db.from('event_provider_operations').update({
      payload: { ...wrapper, external_event_id: externalEventId, provider_link: providerLink, conferencing },
      updated_at: new Date().toISOString(),
    }).eq('id', operation.id)
    await finalizeCreatedReplica(db, {
      operation, event, calendar, externalEventId, providerLink, timezone, conferencing,
      warnings: metadata.warnings,
    })
    await completeOperation(db, operation.id)
    return 'succeeded'
  }

  const { data: replica, error: replicaError } = await db.from('event_replicas').select('*')
    .eq('user_id', operation.user_id).eq('user_event_id', operation.user_event_id)
    .eq('external_calendar_row_id', calendar.id).maybeSingle()
  if (replicaError || !replica?.external_event_id) throw new Error('PROVIDER_EVENT_ID_MISSING')
  const externalEventId = replica.external_event_id as string
  let providerLink: string | null = replica.provider_link ?? null
  let conferencing: ConferencingResult | undefined

  const agentFeature = operation.provider === 'google' ? wrapper.google_agent_feature as AgentFeature | undefined : undefined
  const access = agentFeature ? await runAsAgent(agentFeature, () => resolveGoogleAgentAccess(operation.user_id)) : null
  if (wrapper.google_mcp_only && access?.via !== 'mcp') throw new GoogleAgentConsentRequiredError()

  if (operation.provider === 'google' && access?.via === 'mcp') {
    if (operation.operation === 'cancel') await access.calendar.deleteEvent(calendar.external_id, externalEventId)
    else {
      const result = await access.calendar.updateEvent(calendar.external_id, externalEventId, {
        title: event.title, description: event.description, location: event.location,
        startTime: event.start_time, endTime: event.end_time, allDay: event.all_day ?? false,
        timezone, attendees: Array.isArray(wrapper.google_attendees) ? attendees : undefined,
        reminderMinutes: metadata.reminderMinutes, colorId: metadata.googleColorId,
        recurrenceRule: event.recurrence_rule, addMeet: wrapper.add_meet === true,
      })
      providerLink = result.htmlLink || null
      conferencing = result.conferencing
    }
  } else if (operation.provider === 'google') {
    const connection = await getGoogleConnection(db, operation.user_id)
    if (!connection || connection.id !== calendar.connection_id) throw new Error('GOOGLE_CONNECTION_NOT_ACTIVE')
    const fresh = await ensureFreshGoogleToken(db, connection)
    if (operation.operation === 'cancel') await deleteEventFromGoogle(fresh, calendar.external_id, externalEventId)
    else {
      const result = await updateEventOnGoogle(fresh, calendar.external_id, externalEventId, {
        title: event.title, description: event.description, location: event.location,
        startTime: event.start_time, endTime: event.end_time, allDay: event.all_day ?? false,
        timezone, attendees, reminderMinutes: metadata.reminderMinutes, colorId: metadata.googleColorId,
        recurrenceRule: event.recurrence_rule, addMeet: wrapper.add_meet === true,
      })
      providerLink = result.htmlLink ?? null
      conferencing = result.conferencing
      if (conferencing.status === 'pending' && wrapper.add_meet === true) {
        conferencing = await pollMeetStatus(fresh, calendar.external_id, externalEventId, 3, 800)
      }
    }
  } else if (operation.provider === 'microsoft') {
    const connection = await getMicrosoftConnection(db, operation.user_id)
    if (!connection || connection.id !== calendar.connection_id) throw new Error('MICROSOFT_CONNECTION_NOT_ACTIVE')
    const fresh = await ensureFreshMicrosoftToken(db, connection)
    if (operation.operation === 'cancel') await deleteEventFromMicrosoft(fresh, externalEventId)
    else {
      const result = await updateEventOnMicrosoft(fresh, calendar.external_id, externalEventId, {
        title: event.title, description: event.description, location: event.location,
        startTime: event.start_time, endTime: event.end_time, allDay: event.all_day ?? false,
        timezone, attendees, reminderMinutes: metadata.reminderMinutes.slice(0, 1),
        category: metadata.microsoftCategory, recurrenceRule: event.recurrence_rule,
        addTeams: wrapper.add_teams === true,
      })
      providerLink = result.webLink ?? null
      conferencing = result.conferencing
    }
  } else {
    const connection = await getCalDavConnection(db, operation.user_id)
    if (!connection || connection.id !== calendar.connection_id) throw new Error('CALDAV_CONNECTION_NOT_ACTIVE')
    const fresh = await ensureFreshCalDavToken(db, connection)
    if (operation.operation === 'cancel') {
      await deleteEventFromCalDav(fresh, externalEventId)
    } else {
      const result = await writeEventToCalDav(fresh, calendar.external_id, {
        title: event.title,
        description: event.description,
        location: event.location,
        startTime: event.start_time,
        endTime: event.end_time,
        allDay: event.all_day ?? false,
        timezone,
        recurrenceRule: event.recurrence_rule,
        idempotencyKey: operation.idempotency_key,
        resourceUrl: externalEventId,
      })
      providerLink = result.webLink ?? null
    }
  }

  const now = new Date().toISOString()
  await db.from('event_replicas').update({
    state: operation.operation === 'cancel' ? 'deleted' : 'synced',
    event_version: operation.event_version, provider_link: providerLink,
    warnings: metadata.warnings, last_error: null, last_attempt_at: now,
    synced_at: now, updated_at: now,
  }).eq('id', replica.id)
  await db.from('external_events').update(operation.operation === 'cancel' ? {
    status: 'cancelled', is_stale: true, updated_at: now,
  } : {
    title: event.title, description: event.description ?? null, location: event.location ?? null,
    start_time: event.start_time, end_time: event.end_time, all_day: event.all_day ?? false,
    status: event.status ?? 'confirmed', is_stale: false, updated_at: now,
  }).eq('user_id', operation.user_id).eq('provider', operation.provider)
    .eq('external_calendar_id', calendar.external_id).eq('external_event_id', externalEventId)
  await updateCanonicalConference(db, operation.user_event_id, operation.user_id, conferencing)
  await completeOperation(db, operation.id)
  return 'succeeded'
}

export async function dispatchDueProviderOperations(input: {
  db: any
  workerId?: string
  limit?: number
  now?: Date
  execute?: typeof executeClaimedProviderOperation
}) {
  const workerId = input.workerId ?? `calendar-provider-${crypto.randomUUID()}`
  const now = input.now ?? new Date()
  const { data, error } = await input.db.rpc('claim_event_provider_operations', {
    p_worker_id: workerId,
    p_limit: input.limit ?? 25,
    p_now: now.toISOString(),
    p_lease_seconds: 120,
  })
  if (error) throw new Error(`Failed to claim provider operations: ${error.message}`)
  const operations = (data ?? []) as ClaimedProviderOperation[]
  const results: Array<{ id: string; state: string; error: string | null }> = []
  const execute = input.execute ?? executeClaimedProviderOperation
  for (const operation of operations) {
    try {
      const state = await execute(input.db, operation)
      results.push({ id: operation.id, state, error: null })
    } catch (operationError) {
      const message = integrationErrorMessage(operationError, 'Calendar provider operation failed')
      const retry = operation.attempts < 8 && isRetryableProviderOperationError(operationError)
      const nextAttempt = new Date(now.getTime() + providerRetryDelayMs(operation.attempts)).toISOString()
      await input.db.from('event_provider_operations').update({
        status: retry ? 'retry' : 'failed', next_attempt_at: nextAttempt,
        locked_at: null, locked_by: null, last_error: message, updated_at: now.toISOString(),
        ...(!retry ? { completed_at: now.toISOString() } : {}),
      }).eq('id', operation.id)
      await input.db.from('event_replicas').update({
        state: retry ? 'pending_retry' : 'failed', last_error: message,
        last_attempt_at: now.toISOString(), updated_at: now.toISOString(),
      }).eq('user_event_id', operation.user_event_id)
        .eq('external_calendar_row_id', operation.external_calendar_row_id)
      results.push({ id: operation.id, state: retry ? 'retry' : 'failed', error: message })
    }
  }
  return {
    claimed: operations.length,
    succeeded: results.filter((result) => result.state === 'succeeded').length,
    superseded: results.filter((result) => result.state === 'superseded').length,
    retry: results.filter((result) => result.state === 'retry').length,
    failed: results.filter((result) => result.state === 'failed').length,
    results,
  }
}
