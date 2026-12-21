import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import {
  ensureFreshToken as ensureFreshGoogleToken,
  getGoogleConnection,
  writeEventToGoogle,
  updateEventOnGoogle,
  deleteEventFromGoogle,
  pollMeetStatus,
} from '@/lib/integrations/google'
import {
  ensureFreshToken as ensureFreshMicrosoftToken,
  getMicrosoftConnection,
  writeEventToMicrosoft,
  updateEventOnMicrosoft,
  deleteEventFromMicrosoft,
} from '@/lib/integrations/microsoft'
import {
  ensureFreshToken as ensureFreshCalDavToken,
  getCalDavConnection,
  writeEventToCalDav,
  updateEventOnCalDav,
  deleteEventFromCalDav,
} from '@/lib/integrations/caldav'
import { integrationErrorMessage } from '@/lib/integrations/errorMessage'
import { mapProviderMetadata } from '@/lib/integrations/providerMetadata'
import type { ConferencingResult } from '@/lib/integrations/types'
import type { GoogleEventWritePayload } from '@/lib/integrations/google'
import { currentAgentFeature } from '@/lib/integrations/googleMcp/origin'
import { GoogleAgentConsentRequiredError, resolveGoogleAgentAccess, type GoogleAgentAccess } from '@/lib/integrations/googleMcp/access'

export type CalendarProvider = 'google' | 'microsoft' | 'caldav'

export type WritableCalendar = {
  id: string
  connectionId: string
  externalId: string
  name: string
  provider: CalendarProvider
  isPrimary: boolean
  isWriteDefault: boolean
}

export type DestinationRequest = {
  calendarIds?: string[]
  providers?: CalendarProvider[]
}

export type DestinationResolution = {
  calendars: WritableCalendar[]
  warnings: string[]
  mode: 'explicit_calendars' | 'explicit_providers' | 'saved_defaults' | 'scholarcal_only'
  /** Explicit IDs/providers that could not resolve to a writable calendar. */
  unsatisfiedDestinationCount?: number
}

export type DestinationOutcome = {
  calendar_id: string
  calendar_name: string
  provider: CalendarProvider
  state: 'synced' | 'pending_retry' | 'failed'
  external_event_id: string | null
  provider_link: string | null
  warnings: string[]
  error: string | null
  conferencing?: ConferencingResult
}

type CalendarRow = {
  id: string
  connection_id: string
  external_id: string
  name: string
  is_primary?: boolean | null
  is_read_only?: boolean | null
  sync_enabled?: boolean | null
  is_write_default?: boolean | null
  calendar_integrations?: unknown
}

function relation(value: unknown): Record<string, unknown> {
  if (Array.isArray(value)) return (value[0] ?? {}) as Record<string, unknown>
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

export function chooseCalendarDestinations(
  rows: CalendarRow[],
  request: DestinationRequest,
): DestinationResolution {
  const writable = rows.flatMap((row): WritableCalendar[] => {
    const integration = relation(row.calendar_integrations)
    const provider = integration.provider
    if ((provider !== 'google' && provider !== 'microsoft' && provider !== 'caldav') || integration.status !== 'active') return []
    if (row.is_read_only === true || row.sync_enabled === false) return []
    return [{
      id: row.id,
      connectionId: row.connection_id,
      externalId: row.external_id,
      name: row.name,
      provider,
      isPrimary: row.is_primary === true,
      isWriteDefault: row.is_write_default === true,
    }]
  })

  const explicitIds = Array.from(new Set(request.calendarIds ?? []))
  if (explicitIds.length > 0) {
    const calendars = explicitIds.flatMap((id) => writable.filter((calendar) => calendar.id === id))
    const missing = explicitIds.filter((id) => !calendars.some((calendar) => calendar.id === id))
    return {
      calendars,
      warnings: missing.map((id) => `Calendar ${id} is unavailable or read-only.`),
      mode: 'explicit_calendars',
      unsatisfiedDestinationCount: missing.length,
    }
  }

  const providers = Array.from(new Set(request.providers ?? []))
  if (providers.length > 0) {
    const calendars = providers.flatMap((provider) => {
      const candidates = writable.filter((calendar) => calendar.provider === provider)
      return candidates.find((calendar) => calendar.isWriteDefault)
        ? [candidates.find((calendar) => calendar.isWriteDefault)!]
        : candidates.find((calendar) => calendar.isPrimary)
          ? [candidates.find((calendar) => calendar.isPrimary)!]
          : candidates.slice(0, 1)
    })
    const missing = providers.filter((provider) => !calendars.some((calendar) => calendar.provider === provider))
    return {
      calendars,
      warnings: missing.map((provider) => `No writable ${provider} calendar is connected.`),
      mode: 'explicit_providers',
      unsatisfiedDestinationCount: missing.length,
    }
  }

  const defaults = writable.filter((calendar) => calendar.isWriteDefault)
  return defaults.length > 0
    ? { calendars: defaults, warnings: [], mode: 'saved_defaults', unsatisfiedDestinationCount: 0 }
    : {
        calendars: [],
        warnings: ['No default calendar is selected in Post to Calendars; the event was saved in ScholarCal only.'],
        mode: 'scholarcal_only',
        unsatisfiedDestinationCount: 0,
      }
}

export async function resolveCalendarDestinations(
  supabase: SupabaseClient<Database>,
  userId: string,
  request: DestinationRequest,
): Promise<DestinationResolution> {
  const { data, error } = await (supabase as any)
    .from('external_calendars')
    .select('id,connection_id,external_id,name,is_primary,is_read_only,sync_enabled,is_write_default,calendar_integrations!inner(provider,status)')
    .eq('user_id', userId)

  if (error) throw new Error(`Failed to resolve destination calendars: ${integrationErrorMessage(error)}`)
  return chooseCalendarDestinations((data ?? []) as CalendarRow[], request)
}

type CanonicalEvent = {
  id: string
  title: string
  description: string | null
  location?: string | null
  start_time: string
  end_time: string
  status: string | null
  all_day?: boolean | null
  version?: number
  recurrence_rule?: string | null
}

export async function createProviderReplicas(
  supabase: SupabaseClient<Database>,
  input: {
    userId: string
    commandId: string
    event: CanonicalEvent
    calendars: WritableCalendar[]
    timezone: string
    attendees?: string[]
    color?: string | null
    reminderMinutes?: number[]
    addMeet?: boolean
    addTeams?: boolean
  },
): Promise<DestinationOutcome[]> {
  const outcomes: DestinationOutcome[] = []
  // Agent-driven creates (Ask ScholarCal, a workflow step) write to Google
  // through its Calendar MCP server once agent access is on (SEC-015).
  // When the owner has not granted agent access yet and it is required, each
  // Google calendar reports that as its own failure; the others still write.
  let googleAccess: GoogleAgentAccess = { via: 'rest' }
  let googleAccessError: unknown = null
  if (input.calendars.some((calendar) => calendar.provider === 'google')) {
    try {
      googleAccess = await resolveGoogleAgentAccess(input.userId)
    } catch (error) {
      googleAccessError = error
    }
  }

  for (const calendar of input.calendars) {
    const metadata = mapProviderMetadata({
      provider: calendar.provider,
      color: input.color,
      reminderMinutes: input.reminderMinutes,
    })
    const eventVersion = input.event.version ?? 1
    const operationKey = `${input.commandId}:${calendar.id}:create:v${eventVersion}`
    const baseOutcome = {
      calendar_id: calendar.id,
      calendar_name: calendar.name,
      provider: calendar.provider,
      external_event_id: null,
      provider_link: null,
      warnings: [...metadata.warnings],
      error: null,
    }

    const viaMcp = calendar.provider === 'google' && googleAccess.via === 'mcp'
    const prior = viaMcp ? await readPriorOperation(supabase, input.userId, operationKey) : null
    const agentFeature = calendar.provider === 'google' ? currentAgentFeature() : null
    const operationPayload = {
      title: input.event.title,
      description: input.event.description,
      location: input.event.location ?? null,
      start_time: input.event.start_time,
      end_time: input.event.end_time,
      all_day: input.event.all_day ?? false,
      recurrence_rule: input.event.recurrence_rule ?? null,
      timezone: input.timezone,
      attendees: input.attendees ?? [],
      color: input.color ?? null,
      reminder_minutes: input.reminderMinutes ?? [],
      add_meet: input.addMeet ?? false,
      add_teams: input.addTeams ?? false,
      ...(agentFeature ? { google_agent_feature: agentFeature } : {}),
      ...(calendar.provider === 'google' && (viaMcp || googleAccessError) ? { google_mcp_only: true } : {}),
      ...(prior?.externalEventId ? { external_event_id: prior.externalEventId } : {}),
    }

    const { data: operation, error: operationError } = await (supabase as any)
      .from('event_provider_operations')
      .upsert({
        user_id: input.userId,
        user_event_id: input.event.id,
        external_calendar_row_id: calendar.id,
        provider: calendar.provider,
        operation: 'create',
        idempotency_key: operationKey,
        event_version: eventVersion,
        payload: operationPayload,
        status: 'processing',
        attempts: 1,
        locked_at: new Date().toISOString(),
        locked_by: 'inline',
      }, { onConflict: 'user_id,idempotency_key' })
      .select('id,status')
      .single()

    if (operationError || !operation) {
      outcomes.push({
        ...baseOutcome,
        state: 'failed',
        error: `Provider operation could not be recorded: ${integrationErrorMessage(operationError)}`,
      })
      continue
    }

    try {
      let externalEventId: string
      let providerLink: string | null
      let conferencing: ConferencingResult | undefined

      if (calendar.provider === 'google' && googleAccessError) throw googleAccessError
      if (viaMcp && googleAccess.via === 'mcp') {
        const payload: GoogleEventWritePayload = {
          title: input.event.title,
          description: input.event.description,
          location: input.event.location,
          startTime: input.event.start_time,
          endTime: input.event.end_time,
          allDay: input.event.all_day ?? false,
          timezone: input.timezone,
          attendees: input.attendees,
          reminderMinutes: metadata.reminderMinutes,
          colorId: metadata.googleColorId,
          recurrenceRule: input.event.recurrence_rule,
          addMeet: input.addMeet,
          idempotencyKey: operationKey,
        }
        const mcp = googleAccess.calendar
        const result = (prior?.externalEventId ? await mcp.existingWrite(calendar.externalId, prior.externalEventId, input.addMeet === true) : null)
          ?? (prior ? await mcp.findCreatedEvent(calendar.externalId, payload) : null)
          ?? await mcp.createEvent(calendar.externalId, payload)
        externalEventId = result.googleEventId
        providerLink = result.htmlLink || null
        conferencing = result.conferencing
      } else if (calendar.provider === 'google') {
        const connection = await getGoogleConnection(supabase, input.userId)
        if (!connection || connection.id !== calendar.connectionId) throw new Error('GOOGLE_CONNECTION_NOT_ACTIVE')
        const fresh = await ensureFreshGoogleToken(supabase, connection)
        const result = await writeEventToGoogle(fresh, calendar.externalId, {
          title: input.event.title,
          description: input.event.description,
          location: input.event.location,
          startTime: input.event.start_time,
          endTime: input.event.end_time,
          allDay: input.event.all_day ?? false,
          timezone: input.timezone,
          attendees: input.attendees,
          reminderMinutes: metadata.reminderMinutes,
          colorId: metadata.googleColorId,
          recurrenceRule: input.event.recurrence_rule,
          addMeet: input.addMeet,
          idempotencyKey: operationKey,
        })
        externalEventId = result.googleEventId
        providerLink = result.htmlLink ?? null
        conferencing = result.conferencing
        if (conferencing.status === 'pending' && input.addMeet) {
          conferencing = await pollMeetStatus(fresh, calendar.externalId, result.googleEventId, 3, 800)
        }
      } else if (calendar.provider === 'microsoft') {
        const connection = await getMicrosoftConnection(supabase, input.userId)
        if (!connection || connection.id !== calendar.connectionId) throw new Error('MICROSOFT_CONNECTION_NOT_ACTIVE')
        const fresh = await ensureFreshMicrosoftToken(supabase, connection)
        const result = await writeEventToMicrosoft(fresh, calendar.externalId, {
          title: input.event.title,
          description: input.event.description,
          location: input.event.location,
          startTime: input.event.start_time,
          endTime: input.event.end_time,
          allDay: input.event.all_day ?? false,
          timezone: input.timezone,
          attendees: input.attendees,
          reminderMinutes: metadata.reminderMinutes.slice(0, 1),
          category: metadata.microsoftCategory,
          recurrenceRule: input.event.recurrence_rule,
          addTeams: input.addTeams,
          idempotencyKey: operationKey,
        })
        externalEventId = result.microsoftEventId
        providerLink = result.webLink ?? null
        conferencing = result.conferencing
      } else {
        const connection = await getCalDavConnection(supabase, input.userId)
        if (!connection || connection.id !== calendar.connectionId) throw new Error('CALDAV_CONNECTION_NOT_ACTIVE')
        const fresh = await ensureFreshCalDavToken(supabase, connection)
        const result = await writeEventToCalDav(fresh, calendar.externalId, {
          title: input.event.title,
          description: input.event.description,
          location: input.event.location,
          startTime: input.event.start_time,
          endTime: input.event.end_time,
          allDay: input.event.all_day ?? false,
          timezone: input.timezone,
          recurrenceRule: input.event.recurrence_rule,
          idempotencyKey: operationKey,
        })
        externalEventId = result.externalEventId
        providerLink = result.webLink ?? null
      }

      // Persist provider acknowledgement before local cache/replica writes.
      // A retry can then resume without creating a second provider event if
      // the process dies after Google/Microsoft accepted the first request.
      const { error: receiptError } = await (supabase as any).from('event_provider_operations').update({
        payload: {
          ...operationPayload,
          external_event_id: externalEventId,
          provider_link: providerLink,
          ...(conferencing ? { conferencing } : {}),
        },
        updated_at: new Date().toISOString(),
      }).eq('id', operation.id)

      if (viaMcp && receiptError) throw new Error('GOOGLE_MCP_CREATE_RECEIPT_FAILED')

      if (viaMcp && googleAccess.via === 'mcp' && conferencing?.status === 'pending' && input.addMeet) {
        try {
          conferencing = await googleAccess.calendar.pollConferencing(calendar.externalId, externalEventId, 3, 800)
        } catch {
          // Creation succeeded. A failed Meet lookup leaves conferencing pending.
        }
      }

      const now = new Date().toISOString()
      const { data: externalEvent, error: externalError } = await (supabase as any)
        .from('external_events')
        .upsert({
          user_id: input.userId,
          provider: calendar.provider,
          external_calendar_id: calendar.externalId,
          external_event_id: externalEventId,
          source_type: 'event',
          title: input.event.title,
          description: input.event.description,
          location: input.event.location ?? null,
          start_time: input.event.start_time,
          end_time: input.event.end_time,
          all_day: input.event.all_day ?? false,
          timezone: input.timezone,
          status: input.event.status ?? 'confirmed',
          source_metadata: { providerLink, createdBy: 'scholarcal-command', commandId: input.commandId },
          content_hash: '',
          last_seen_at: now,
          is_stale: false,
          updated_at: now,
        }, { onConflict: 'user_id,provider,external_calendar_id,external_event_id' })
        .select('id')
        .single()

      if (externalError || !externalEvent) {
        throw new Error(`PROVIDER_CACHE_WRITE_FAILED:${integrationErrorMessage(externalError)}`)
      }

      const { data: replica, error: replicaError } = await (supabase as any)
        .from('event_replicas')
        .upsert({
          user_id: input.userId,
          user_event_id: input.event.id,
          external_calendar_row_id: calendar.id,
          provider: calendar.provider,
          external_calendar_id: calendar.externalId,
          external_event_id: externalEventId,
          provider_link: providerLink,
          state: 'synced',
          event_version: eventVersion,
          warnings: metadata.warnings,
          last_error: null,
          last_attempt_at: now,
          synced_at: now,
          updated_at: now,
        }, { onConflict: 'user_event_id,external_calendar_row_id' })
        .select('id')
        .single()

      if (replicaError || !replica) throw new Error(`REPLICA_WRITE_FAILED:${integrationErrorMessage(replicaError)}`)

      if (conferencing && conferencing.type !== 'none') {
        await (supabase as any).from('user_events').update({
          conference_type: conferencing.type,
          conference_link: conferencing.conferenceLink,
          conference_id: conferencing.conferenceId,
          conference_host_link: conferencing.conferenceHostLink,
          conference_metadata: conferencing.conferenceMetadata,
          updated_at: now,
        }).eq('id', input.event.id).eq('user_id', input.userId)
      }

      await (supabase as any).from('event_links').upsert({
        user_event_id: input.event.id,
        external_event_id: externalEvent.id,
        link_type: 'mirror',
      }, { onConflict: 'user_event_id,external_event_id' })

      await (supabase as any).from('event_provider_operations').update({
        event_replica_id: replica.id,
        ...(viaMcp && conferencing ? {
          payload: { ...operationPayload, external_event_id: externalEventId, provider_link: providerLink, conferencing },
        } : {}),
        status: 'succeeded',
        completed_at: now,
        locked_at: null,
        locked_by: null,
        last_error: null,
        updated_at: now,
      }).eq('id', operation.id)

      outcomes.push({
        ...baseOutcome,
        state: 'synced',
        external_event_id: externalEventId,
        provider_link: providerLink,
        ...(conferencing ? { conferencing } : {}),
      })
    } catch (error) {
      const message = integrationErrorMessage(error, 'Calendar provider write failed')
      const retryable = !(error instanceof GoogleAgentConsentRequiredError)
        && !/FORBIDDEN|PERMISSION|NOT_ACTIVE|CALENDAR_NOT_FOUND|CALDAV_AUTH_EXPIRED/.test(message)
      const now = new Date().toISOString()
      await (supabase as any).from('event_provider_operations').update({
        status: retryable ? 'retry' : 'failed',
        next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
        locked_at: null,
        locked_by: null,
        last_error: message,
        updated_at: now,
      }).eq('id', operation.id)

      await (supabase as any).from('event_replicas').upsert({
        user_id: input.userId,
        user_event_id: input.event.id,
        external_calendar_row_id: calendar.id,
        provider: calendar.provider,
        external_calendar_id: calendar.externalId,
        state: retryable ? 'pending_retry' : 'failed',
        event_version: eventVersion,
        warnings: metadata.warnings,
        last_error: message,
        last_attempt_at: now,
        updated_at: now,
      }, { onConflict: 'user_event_id,external_calendar_row_id' })

      outcomes.push({
        ...baseOutcome,
        state: retryable ? 'pending_retry' : 'failed',
        error: message,
      })
    }
  }

  return outcomes
}

export async function propagateProviderReplicaMutation(
  supabase: SupabaseClient<Database>,
  input: {
    userId: string
    commandId: string
    operation: 'update' | 'cancel'
    event: CanonicalEvent
    timezone: string
    attendees?: string[]
    color?: string | null
    reminderMinutes?: number[]
    addMeet?: boolean
    addTeams?: boolean
  },
): Promise<DestinationOutcome[]> {
  const { data, error } = await (supabase as any)
    .from('event_replicas')
    .select('id,external_calendar_row_id,provider,external_calendar_id,external_event_id,event_version,state,external_calendars(id,connection_id,name)')
    .eq('user_id', input.userId)
    .eq('user_event_id', input.event.id)
    .neq('state', 'deleted')

  if (error) throw new Error(`Failed to load provider replicas: ${integrationErrorMessage(error)}`)
  const outcomes: DestinationOutcome[] = []

  const agentFeature = currentAgentFeature()
  let googleAccess: GoogleAgentAccess = { via: 'rest' }
  let googleAccessError: unknown = null
  if (agentFeature && (data ?? []).some((row: { provider: string }) => row.provider === 'google')) {
    try {
      googleAccess = await resolveGoogleAgentAccess(input.userId)
    } catch (error) {
      googleAccessError = error
    }
  }

  for (const row of data ?? []) {
    const calendarRelation = relation(row.external_calendars)
    const provider = row.provider as CalendarProvider
    const calendarId = row.external_calendar_row_id as string
    const calendarName = String(calendarRelation.name ?? provider)
    const externalEventId = typeof row.external_event_id === 'string' ? row.external_event_id : null
    const eventVersion = input.event.version ?? (Number(row.event_version ?? 0) + 1)
    const metadata = mapProviderMetadata({
      provider,
      color: input.color,
      reminderMinutes: input.reminderMinutes,
    })
    const operationKey = `${input.commandId}:${calendarId}:${input.operation}:v${eventVersion}`
    const { data: operation, error: operationError } = await (supabase as any)
      .from('event_provider_operations')
      .upsert({
        user_id: input.userId,
        user_event_id: input.event.id,
        event_replica_id: row.id,
        external_calendar_row_id: calendarId,
        provider,
        operation: input.operation,
        idempotency_key: operationKey,
        event_version: eventVersion,
        payload: {
          event: input.event,
          timezone: input.timezone,
          attendees: input.attendees ?? [],
          ...(provider === 'google' && agentFeature ? {
            google_agent_feature: agentFeature,
            google_mcp_only: googleAccess.via === 'mcp' || Boolean(googleAccessError),
            google_attendees: input.attendees ?? null,
          } : {}),
          color: input.color ?? null,
          reminder_minutes: input.reminderMinutes ?? [],
          add_meet: input.addMeet ?? false,
          add_teams: input.addTeams ?? false,
        },
        status: 'processing',
        attempts: 1,
        locked_at: new Date().toISOString(),
        locked_by: 'inline',
      }, { onConflict: 'user_id,idempotency_key' })
      .select('id')
      .single()

    if (operationError || !operation) {
      outcomes.push({
        calendar_id: calendarId, calendar_name: calendarName, provider,
        state: 'failed', external_event_id: externalEventId, provider_link: null,
        warnings: metadata.warnings,
        error: `Provider operation could not be recorded: ${integrationErrorMessage(operationError)}`,
      })
      continue
    }

    try {
      if (!externalEventId) throw new Error('PROVIDER_EVENT_ID_MISSING')
      let providerLink: string | null = null
      let conferencing: ConferencingResult | undefined
      if (provider === 'google' && googleAccessError) throw googleAccessError
      if (provider === 'google' && googleAccess.via === 'mcp') {
        if (input.operation === 'cancel') {
          await googleAccess.calendar.deleteEvent(row.external_calendar_id, externalEventId)
        } else {
          const result = await googleAccess.calendar.updateEvent(row.external_calendar_id, externalEventId, {
            title: input.event.title, description: input.event.description, location: input.event.location,
            startTime: input.event.start_time, endTime: input.event.end_time,
            allDay: input.event.all_day ?? false, timezone: input.timezone,
            attendees: input.attendees, reminderMinutes: metadata.reminderMinutes,
            colorId: metadata.googleColorId, recurrenceRule: input.event.recurrence_rule, addMeet: input.addMeet,
          })
          providerLink = result.htmlLink || null
          conferencing = result.conferencing
        }
      } else if (provider === 'google') {
        const connection = await getGoogleConnection(supabase, input.userId)
        if (!connection) throw new Error('GOOGLE_CONNECTION_NOT_ACTIVE')
        const fresh = await ensureFreshGoogleToken(supabase, connection)
        if (input.operation === 'cancel') {
          await deleteEventFromGoogle(fresh, row.external_calendar_id, externalEventId)
        } else {
          const result = await updateEventOnGoogle(fresh, row.external_calendar_id, externalEventId, {
            title: input.event.title,
            description: input.event.description,
            location: input.event.location,
            startTime: input.event.start_time,
            endTime: input.event.end_time,
            allDay: input.event.all_day ?? false,
            timezone: input.timezone,
            attendees: input.attendees,
            reminderMinutes: metadata.reminderMinutes,
            colorId: metadata.googleColorId,
            recurrenceRule: input.event.recurrence_rule,
            addMeet: input.addMeet,
          })
          providerLink = result.htmlLink ?? null
          conferencing = result.conferencing
          if (conferencing.status === 'pending' && input.addMeet) {
            conferencing = await pollMeetStatus(fresh, row.external_calendar_id, externalEventId, 3, 800)
          }
        }
      } else if (provider === 'microsoft') {
        const connection = await getMicrosoftConnection(supabase, input.userId)
        if (!connection) throw new Error('MICROSOFT_CONNECTION_NOT_ACTIVE')
        const fresh = await ensureFreshMicrosoftToken(supabase, connection)
        if (input.operation === 'cancel') {
          await deleteEventFromMicrosoft(fresh, externalEventId)
        } else {
          const result = await updateEventOnMicrosoft(fresh, row.external_calendar_id, externalEventId, {
            title: input.event.title,
            description: input.event.description,
            location: input.event.location,
            startTime: input.event.start_time,
            endTime: input.event.end_time,
            allDay: input.event.all_day ?? false,
            timezone: input.timezone,
            attendees: input.attendees,
            reminderMinutes: metadata.reminderMinutes.slice(0, 1),
            category: metadata.microsoftCategory,
            recurrenceRule: input.event.recurrence_rule,
            addTeams: input.addTeams,
          })
          providerLink = result.webLink ?? null
          conferencing = result.conferencing
        }
      } else {
        const connection = await getCalDavConnection(supabase, input.userId)
        if (!connection) throw new Error('CALDAV_CONNECTION_NOT_ACTIVE')
        const fresh = await ensureFreshCalDavToken(supabase, connection)
        if (input.operation === 'cancel') {
          await deleteEventFromCalDav(fresh, externalEventId)
        } else {
          const result = await updateEventOnCalDav(fresh, row.external_calendar_id, externalEventId, {
            title: input.event.title,
            description: input.event.description,
            location: input.event.location,
            startTime: input.event.start_time,
            endTime: input.event.end_time,
            allDay: input.event.all_day ?? false,
            timezone: input.timezone,
            recurrenceRule: input.event.recurrence_rule,
            idempotencyKey: operation.idempotency_key,
          })
          providerLink = result.webLink ?? null
        }
      }

      const now = new Date().toISOString()
      await (supabase as any).from('event_replicas').update({
        state: input.operation === 'cancel' ? 'deleted' : 'synced',
        event_version: eventVersion,
        provider_link: providerLink,
        warnings: metadata.warnings,
        last_error: null,
        last_attempt_at: now,
        synced_at: now,
        updated_at: now,
      }).eq('id', row.id)
      await (supabase as any).from('external_events').update(input.operation === 'cancel' ? {
        status: 'cancelled', is_stale: true, updated_at: now,
      } : {
        title: input.event.title,
        description: input.event.description,
        location: input.event.location ?? null,
        start_time: input.event.start_time,
        end_time: input.event.end_time,
        all_day: input.event.all_day ?? false,
        status: input.event.status ?? 'confirmed',
        is_stale: false,
        updated_at: now,
      }).eq('user_id', input.userId)
        .eq('provider', provider)
        .eq('external_calendar_id', row.external_calendar_id)
        .eq('external_event_id', externalEventId)
      await (supabase as any).from('event_provider_operations').update({
        status: 'succeeded', completed_at: now, locked_at: null, locked_by: null,
        last_error: null, updated_at: now,
      }).eq('id', operation.id)

      if (conferencing && conferencing.type !== 'none') {
        await (supabase as any).from('user_events').update({
          conference_type: conferencing.type,
          conference_link: conferencing.conferenceLink,
          conference_id: conferencing.conferenceId,
          conference_host_link: conferencing.conferenceHostLink,
          conference_metadata: conferencing.conferenceMetadata,
          updated_at: now,
        }).eq('id', input.event.id).eq('user_id', input.userId)
      }

      outcomes.push({
        calendar_id: calendarId, calendar_name: calendarName, provider,
        state: 'synced', external_event_id: externalEventId, provider_link: providerLink,
        warnings: metadata.warnings, error: null,
        ...(conferencing ? { conferencing } : {}),
      })
    } catch (error) {
      const message = integrationErrorMessage(error, 'Calendar provider mutation failed')
      const retryable = !(error instanceof GoogleAgentConsentRequiredError)
        && !/FORBIDDEN|PERMISSION|NOT_ACTIVE|NOT_FOUND|CALDAV_AUTH_EXPIRED|RECURRENCE_UNSUPPORTED/.test(message)
      const now = new Date().toISOString()
      await (supabase as any).from('event_provider_operations').update({
        status: retryable ? 'retry' : 'failed',
        next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
        locked_at: null, locked_by: null, last_error: message, updated_at: now,
      }).eq('id', operation.id)
      await (supabase as any).from('event_replicas').update({
        state: retryable ? 'pending_retry' : 'failed',
        last_error: message, last_attempt_at: now, updated_at: now,
      }).eq('id', row.id)
      outcomes.push({
        calendar_id: calendarId, calendar_name: calendarName, provider,
        state: retryable ? 'pending_retry' : 'failed', external_event_id: externalEventId,
        provider_link: null, warnings: metadata.warnings, error: message,
      })
    }
  }
  return outcomes
}

/** What an earlier attempt of the same create left behind, if any. */
async function readPriorOperation(
  supabase: SupabaseClient<Database>,
  userId: string,
  idempotencyKey: string,
): Promise<{ externalEventId: string | null } | null> {
  const { data } = await (supabase as any)
    .from('event_provider_operations')
    .select('payload')
    .eq('user_id', userId)
    .eq('idempotency_key', idempotencyKey)
    .maybeSingle()
  if (!data) return null
  const externalEventId = (data.payload as Record<string, unknown> | null)?.external_event_id
  return { externalEventId: typeof externalEventId === 'string' && externalEventId ? externalEventId : null }
}
