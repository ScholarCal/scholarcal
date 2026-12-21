import { calendarIntegrations } from '@/lib/integrations/calendarIntegrationTable'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { ExistingMirrorLinks } from './existingMirrorLinks'
import { IngestAuditBatch } from './ingestAuditBatch'
import {
  getCanvasConnection,
  listAssignments,
  listCalendars,
  listEvents,
} from '@/lib/integrations/canvas'
import {
  markStaleEvents,
  upsertExternalEvents,
  calendarDiscoveryRow,
  type CanvasFetchDiagnostics,
  type NormalizedEvent,
  type SyncResult,
} from '@/lib/integrations/types'
import { reconcileUpdatedEvents } from '@/lib/integrations/reconciliation'
import { integrationErrorMessage } from '@/lib/integrations/errorMessage'
import { syncCanvasAssignmentTask } from '@/lib/planning/canvasAssignmentPlanning'
import { cancelTasksForSource } from '@/lib/tasks/lifecycle'
import {
  applyDefaultRemindersToSyncedEvent,
  loadReminderDefaults,
} from '@/lib/notifications/defaultReminders'

type FetchOutcome = {
  data: NormalizedEvent[]
  error: string | null
  authExpired: boolean
}

function emptyResult(windowStart: string, windowEnd: string): SyncResult {
  return {
    connectionId: '',
    status: 'failed',
    eventsInserted: 0,
    eventsUpdated: 0,
    eventsUnchanged: 0,
    eventsStaled: 0,
    proposedCreated: 0,
    error: null,
    windowStart,
    windowEnd,
    durationMs: 0,
  }
}

function isCanvasAuthExpiredError(error: unknown): boolean {
  return error instanceof Error && error.message === 'CANVAS_AUTH_EXPIRED'
}

function parseFetchError(error: unknown): string {
  if (error instanceof Error) return error.message
  return 'Unknown Canvas fetch error'
}

function toCourseIds(contextCodes: string[]): number[] {
  const ids = new Set<number>()
  for (const code of contextCodes) {
    if (!code.startsWith('course_')) continue
    const parsed = Number(code.slice('course_'.length))
    if (Number.isFinite(parsed)) ids.add(parsed)
  }
  return [...ids]
}

function eventKey(event: Pick<NormalizedEvent, 'provider' | 'externalCalendarId' | 'externalEventId'>): string {
  return `${event.provider}|${event.externalCalendarId}|${event.externalEventId}`
}

export async function runCanvasSync(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<SyncResult> {
  const startTimeMs = Date.now()
  const windowStartDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const windowEndDate = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000)
  const windowStart = windowStartDate.toISOString()
  const windowEnd = windowEndDate.toISOString()

  const result = emptyResult(windowStart, windowEnd)

  let syncRunId: string | null = null
  let credentialColumn: 'access_token' | 'canvas_access_token' = 'canvas_access_token'
  let credential = ''
  let connectionId = ''
  let allEvents: NormalizedEvent[] = []
  let eventsInserted = 0
  let eventsUpdated = 0
  let eventsUnchanged = 0
  let eventsStaled = 0
  let proposedCreated = 0
  let status: SyncResult['status'] = 'success'
  let errorMessage: string | null = null
  let hadPartialError = false
  const diagnostics: CanvasFetchDiagnostics = {}

  try {
    // STEP 1 — Load connection
    const connection = await getCanvasConnection(supabase, userId)
    if (!connection) {
      status = 'failed'
      errorMessage = 'No active Canvas connection found'
      return {
        ...result,
        status,
        error: errorMessage,
        durationMs: Date.now() - startTimeMs,
      }
    }

    credentialColumn = connection.credentialColumn ?? 'canvas_access_token'
    credential = connection.accessToken
    connectionId = connection.id
    result.connectionId = connection.id

    // STEP 3 — Insert sync_run record
    const { data: syncRun, error: syncRunInsertError } = await supabase
      .from('sync_runs')
      .insert({
        connection_id: connection.id,
        user_id: userId,
        status: 'running',
        window_start: windowStart,
        window_end: windowEnd,
      })
      .select('id')
      .single()

    if (syncRunInsertError || !syncRun) {
      status = 'failed'
      errorMessage = syncRunInsertError?.message ?? 'Failed to create sync run'
      return {
        ...result,
        status,
        error: errorMessage,
        durationMs: Date.now() - startTimeMs,
      }
    }

    syncRunId = syncRun.id

    // STEP 4 — List calendars -> upsert external_calendars
    const calendars = await listCalendars(connection)
    if (calendars.length > 0) {
      const { error: calendarUpsertError } = await supabase
        .from('external_calendars')
        .upsert(
          calendars.map(calendarDiscoveryRow),
          { onConflict: 'connection_id,external_id', ignoreDuplicates: false }
        )

      if (calendarUpsertError) {
        status = 'failed'
        errorMessage = `Failed to upsert external calendars: ${calendarUpsertError.message}`
        return {
          ...result,
          connectionId,
          status,
          error: errorMessage,
          durationMs: Date.now() - startTimeMs,
        }
      }
    }

    const contextCodes = calendars.map((calendar) => calendar.contextCode)
    const courseIds = toCourseIds(contextCodes)

    // STEP 5 — Fetch events + assignments concurrently
    const [calendarOutcome, assignmentOutcome] = await Promise.all([
      listEvents(connection, contextCodes, { start: windowStartDate, end: windowEndDate }, diagnostics)
        .then<FetchOutcome>((data) => ({ data, error: null, authExpired: false }))
        .catch<FetchOutcome>((error: unknown) => ({
          data: [],
          error: `calendar_events: ${parseFetchError(error)}`,
          authExpired: isCanvasAuthExpiredError(error),
        })),
      listAssignments(connection, courseIds, { start: windowStartDate, end: windowEndDate }, diagnostics)
        .then<FetchOutcome>((data) => ({ data, error: null, authExpired: false }))
        .catch<FetchOutcome>((error: unknown) => ({
          data: [],
          error: `assignments: ${parseFetchError(error)}`,
          authExpired: isCanvasAuthExpiredError(error),
        })),
    ])

    if (calendarOutcome.authExpired || assignmentOutcome.authExpired) {
      throw new Error('CANVAS_AUTH_EXPIRED')
    }

    if (calendarOutcome.error || assignmentOutcome.error) {
      hadPartialError = true
      const errors = [calendarOutcome.error, assignmentOutcome.error].filter((e): e is string => Boolean(e))
      errorMessage = errors.join(' | ')
    }

    const forbiddenCalendarIds = diagnostics.calendar_events?.forbidden_course_ids ?? []
    const forbiddenAssignmentIds = diagnostics.assignments?.forbidden_course_ids ?? []
    if (forbiddenCalendarIds.length > 0 || forbiddenAssignmentIds.length > 0) {
      hadPartialError = true
      const partialReason = 'Partial sync: restricted Canvas course access (403)'
      errorMessage = errorMessage ? `${errorMessage} | ${partialReason}` : partialReason
    }

    allEvents = [...calendarOutcome.data, ...assignmentOutcome.data]
    const seenEventIds = allEvents.map((event) => event.externalEventId)

    // STEP 6 — Upsert external_events
    const syncStartIso = new Date().toISOString()
    const upsertCounts = await upsertExternalEvents(supabase, allEvents)
    eventsInserted = upsertCounts.inserted
    eventsUpdated = upsertCounts.updated
    eventsUnchanged = upsertCounts.unchanged
    const changedExternalIds = upsertCounts.updatedExternalIds

    // STEP 6.5 — Project every current Canvas assignment into the task inbox.
    // This is intentionally separate from study-time scheduling: sync may
    // update a deadline task, but only an owner-confirmed proposal may create
    // task_blocks or calendar events (PLN-007..009).
    for (const assignment of allEvents.filter((event) => event.sourceType === 'assignment')) {
      try {
        await syncCanvasAssignmentTask({
          db: supabase,
          userId,
          normalizedEvent: assignment,
        })
      } catch (taskProjectionError) {
        hadPartialError = true
        const message = taskProjectionError instanceof Error
          ? taskProjectionError.message
          : 'Failed to project Canvas assignment task'
        errorMessage = [errorMessage, `Failed to project Canvas assignment task: ${message}`]
          .filter((value): value is string => Boolean(value))
          .join(' | ')
      }
    }

    // STEP 7 — Mark stale events
    // A missing course on a partial fetch is not evidence of removal.
    if (!hadPartialError && seenEventIds.length > 0) {
      eventsStaled = await markStaleEvents(
        supabase,
        userId,
        'canvas',
        seenEventIds,
        windowStartDate,
        windowEndDate
      )
    }

    // STEP 7.1 — Assignments that left Canvas take their tasks with them
    // (best-effort: a cancellation failure must not fail the sync)
    if (eventsStaled > 0) {
      try {
        const { data: staleRows } = await supabase
          .from('external_events')
          .select('external_event_id')
          .eq('user_id', userId)
          .eq('provider', 'canvas')
          .eq('is_stale', true)
          .gte('updated_at', syncStartIso)

        const staleRefs = (staleRows ?? [])
          .map((row: { external_event_id: string | null }) => row.external_event_id)
          .filter((id: string | null): id is string => typeof id === 'string')

        if (staleRefs.length > 0) {
          await cancelTasksForSource({
            db: supabase as never,
            userId,
            sourceType: 'canvas_assignment',
            sourceRefs: staleRefs,
          })
        }
      } catch (cancelError) {
        console.error('[canvasSync.cancelStaleTasks.failed]', {
          userId,
          error: cancelError instanceof Error ? cancelError.message : String(cancelError),
        })
      }
    }

    // STEP 7.5 — Reconcile changed external events with confirmed local commitments
    if (changedExternalIds.length > 0) {
      const reconcileResult = await reconcileUpdatedEvents(supabase, userId, changedExternalIds)
      if (reconcileResult.errors.length > 0) {
        hadPartialError = true
        errorMessage = [errorMessage, reconcileResult.errors.join(' | ')].filter(Boolean).join(' | ')
      }
    }

    // STEP 8 — Propose new commitments for newly inserted external events
    const { data: newExternalRows, error: newExternalQueryError } = await supabase
      .from('external_events')
      .select('id, provider, external_calendar_id, external_event_id, all_day')
      .eq('user_id', userId)
      .eq('provider', 'canvas')
      .gte('created_at', syncStartIso)

    if (newExternalQueryError) {
      hadPartialError = true
      errorMessage = [errorMessage, `Failed to query newly inserted external events: ${newExternalQueryError.message}`]
        .filter((v): v is string => Boolean(v))
        .join(' | ')
    } else {
      const inputMap = new Map<string, NormalizedEvent>()
      for (const event of allEvents) {
        inputMap.set(eventKey(event), event)
      }

      // `.select('*')` on external_events degrades to never[] under the
      // generated Database type; name the shape we actually read.
      type MirrorSourceRow = {
        id: string
        provider: NormalizedEvent['provider']
        external_calendar_id: string
        external_event_id: string
        all_day: boolean | null
      }
      const externalRows = (newExternalRows ?? []) as unknown as MirrorSourceRow[]

      // Read once per sync, and only when something will actually be mirrored.
      const reminderDefaults = externalRows.length > 0
        ? await loadReminderDefaults(supabase, userId)
        : null

      const existingLinks = await new ExistingMirrorLinks(supabase).load(externalRows.map(row => row.id))
      if (existingLinks.error) {
        hadPartialError = true
        errorMessage = [errorMessage, existingLinks.error].filter(Boolean).join(' | ')
      }
      const ingestAudits = new IngestAuditBatch(supabase)

      for (const externalEvent of externalRows) {
        // A failed lookup must not create an unchecked duplicate.
        if (existingLinks.error || existingLinks.ids.has(externalEvent.id)) continue
        const key = eventKey({
          provider: externalEvent.provider,
          externalCalendarId: externalEvent.external_calendar_id,
          externalEventId: externalEvent.external_event_id,
        })

        const source = inputMap.get(key)
        if (!source) continue

        const { data: createdUserEvent, error: userEventInsertError } = await supabase
          .from('user_events')
          .insert({
            user_id: userId,
            title: source.title,
            start_time: source.startTime,
            end_time: source.endTime,
            status: 'proposed',
            description: source.description,
            source: 'canvas',
            all_day: externalEvent.all_day ?? false,
          })
          .select('id')
          .single()

        if (userEventInsertError || !createdUserEvent) {
          hadPartialError = true
          errorMessage = [errorMessage, `Failed to insert proposed user_event: ${userEventInsertError?.message ?? 'unknown'}`]
            .filter((v): v is string => Boolean(v))
            .join(' | ')
          continue
        }

        // A Canvas due date or CalDAV event should remind like anything else.
        // Best-effort: never fail a sync over a reminder.
        await applyDefaultRemindersToSyncedEvent({
          db: supabase,
          settings: reminderDefaults,
          event: {
            id: createdUserEvent.id,
            user_id: userId,
            title: source.title,
            start_time: source.startTime,
            end_time: source.endTime,
            all_day: externalEvent.all_day ?? false,
            status: 'proposed',
            source: 'canvas',
            reminder_schedule: null,
          },
        })

        const { error: linkInsertError } = await supabase
          .from('event_links')
          .insert({
            user_event_id: createdUserEvent.id,
            external_event_id: externalEvent.id,
            link_type: 'source',
          })

        if (linkInsertError) {
          hadPartialError = true
          errorMessage = [errorMessage, `Failed to insert event_link: ${linkInsertError.message}`]
            .filter((v): v is string => Boolean(v))
            .join(' | ')
        }

        await ingestAudits.record({
          user_id: userId,
          event_type: 'ingest',
          subject_id: externalEvent.id,
          subject_table: 'external_events',
          payload: {
            title: source.title,
            source_type: source.sourceType,
            external_event_id: source.externalEventId,
          },
          entity_type: 'external_event',
          entity_id: externalEvent.id,
          actor_type: 'system',
        })

        proposedCreated += 1
      }
      const auditErrors = await ingestAudits.finish()
      if (auditErrors.length) {
        hadPartialError = true
        errorMessage = [errorMessage, ...auditErrors].filter(Boolean).join(' | ')
      }
    }

    // STEP 9 — Update connection metadata
    const { error: connectionUpdateError } = await calendarIntegrations(supabase)
      .update({
        ...(!hadPartialError && { last_sync_at: new Date().toISOString() }),
        sync_cursor: windowEnd,
        last_sync_error: hadPartialError ? 'partial_sync' : null,
      })
      .eq('id', connection.id).eq('status', 'active').eq(credentialColumn, credential)

    if (connectionUpdateError) {
      hadPartialError = true
      errorMessage = [errorMessage, `Failed to update connection metadata: ${connectionUpdateError.message}`]
        .filter((v): v is string => Boolean(v))
        .join(' | ')
    }

    if (hadPartialError) {
      status = 'partial'
    }
  } catch (error: unknown) {
    status = 'failed'
    errorMessage = integrationErrorMessage(error, 'Unhandled calendar sync error')
    if (connectionId && isCanvasAuthExpiredError(error)) {
      errorMessage = 'Canvas token expired — reconnect required'
      const { error: writeError } = await calendarIntegrations(supabase)
        .update({ status: 'expired', last_sync_error: 'CANVAS_AUTH_EXPIRED' })
        .eq('id', connectionId).eq('status', 'active')
        .eq(credentialColumn, credential)
      if (writeError) errorMessage += ' (could not save connection status)'
    }
  } finally {
    const finalizedStatus = status
    const finalizedError = finalizedStatus === 'success' ? null : errorMessage

    if (syncRunId) {
      await supabase
        .from('sync_runs')
        .update({
          status: finalizedStatus,
          ended_at: new Date().toISOString(),
          events_fetched: allEvents.length,
          events_inserted: eventsInserted,
          events_updated: eventsUpdated,
          events_staled: eventsStaled,
          error_detail: finalizedError ? { error: finalizedError } : null,
        })
        .eq('id', syncRunId)
    }

    result.connectionId = connectionId
    result.status = finalizedStatus
    result.eventsInserted = eventsInserted
    result.eventsUpdated = eventsUpdated
    result.eventsUnchanged = eventsUnchanged
    result.eventsStaled = eventsStaled
    result.proposedCreated = proposedCreated
    result.error = finalizedError
    result.durationMs = Date.now() - startTimeMs
  }

  const hasDiagnostics =
    (diagnostics.calendar_events?.forbidden_course_ids?.length ?? 0) > 0
    || (diagnostics.assignments?.forbidden_course_ids?.length ?? 0) > 0

  if (hasDiagnostics) {
    result.diagnostics = { canvas: diagnostics }
  }

  return result
}
