import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { ExistingMirrorLinks } from './existingMirrorLinks'
import { withGoogleAuthRetry } from './googleAuthRetry'
import { IngestAuditBatch } from './ingestAuditBatch'
import {
  fetchDisabledCalendarIds,
  markStaleEvents,
  upsertExternalEvents,
  calendarDiscoveryRow,
  type NormalizedEvent,
  type SyncResult,
} from '@/lib/integrations/types'
import {
  getGoogleConnection,
  ensureFreshToken,
  listCalendars,
  listEvents,
  markCancelledEvents,
} from '@/lib/integrations/google'
import { reconcileUpdatedEvents } from '@/lib/integrations/reconciliation'
import { integrationErrorMessage } from '@/lib/integrations/errorMessage'
import {
  applyDefaultRemindersToSyncedEvent,
  loadReminderDefaults,
} from '@/lib/notifications/defaultReminders'
import { excludeCanonicalReplicaOccurrences } from '@/lib/integrations/replicaProjectionFilter'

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

function eventKey(event: Pick<NormalizedEvent, 'provider' | 'externalCalendarId' | 'externalEventId'>): string {
  return `${event.provider}|${event.externalCalendarId}|${event.externalEventId}`
}

type StoredGoogleCalendarState = {
  external_id: string
  sync_enabled?: boolean | null
  is_write_default?: boolean | null
  use_for_availability?: boolean | null
}

async function retireMissingGoogleCalendars(
  supabase: SupabaseClient<Database>,
  userId: string,
  connectionId: string,
  discoveredCalendarIds: Set<string>,
): Promise<number> {
  // A successful Google discovery always includes at least the primary
  // calendar. Do not retire anything from an anomalous empty response.
  if (discoveredCalendarIds.size === 0) return 0

  const { data, error } = await (supabase as any)
    .from('external_calendars')
    .select('external_id,sync_enabled,is_write_default,use_for_availability')
    .eq('connection_id', connectionId)
    .eq('user_id', userId)
  if (error) throw new Error(`GOOGLE_CALENDAR_RECONCILIATION_LOOKUP_FAILED:${error.code ?? 'unknown'}`)

  const retiredCalendarIds = ((data ?? []) as StoredGoogleCalendarState[])
    .filter((calendar) => !discoveredCalendarIds.has(calendar.external_id))
    .filter((calendar) => (
      calendar.sync_enabled === true
      || calendar.is_write_default === true
      || calendar.use_for_availability === true
    ))
    .map((calendar) => calendar.external_id)
  if (retiredCalendarIds.length === 0) return 0

  const retiredAt = new Date().toISOString()
  const { error: calendarError } = await (supabase as any)
    .from('external_calendars')
    .update({
      sync_enabled: false,
      is_write_default: false,
      use_for_availability: false,
      updated_at: retiredAt,
    })
    .eq('connection_id', connectionId)
    .eq('user_id', userId)
    .in('external_id', retiredCalendarIds)
  if (calendarError) {
    throw new Error(`GOOGLE_CALENDAR_RECONCILIATION_UPDATE_FAILED:${calendarError.code ?? 'unknown'}`)
  }

  const { data: staleRows, error: staleError } = await (supabase as any)
    .from('external_events')
    .update({ is_stale: true, updated_at: retiredAt })
    .eq('user_id', userId)
    .eq('provider', 'google')
    .in('external_calendar_id', retiredCalendarIds)
    .eq('is_stale', false)
    .select('id')
  if (staleError) {
    throw new Error(`GOOGLE_CALENDAR_RECONCILIATION_STALE_FAILED:${staleError.code ?? 'unknown'}`)
  }

  return staleRows?.length ?? 0
}

export async function runGoogleSync(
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

  try {
    // STEP 1 — Load connection
    const connection = await getGoogleConnection(supabase, userId)
    if (!connection) {
      status = 'failed'
      errorMessage = 'No active Google connection found'
      return {
        ...result,
        status,
        error: errorMessage,
        durationMs: Date.now() - startTimeMs,
      }
    }

    connectionId = connection.id
    result.connectionId = connection.id

    // STEP 2 — Refresh token if needed
    let freshConnection
    try {
      freshConnection = await ensureFreshToken(supabase, connection)
    } catch (err) {
      if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
        status = 'failed'
        errorMessage = 'Google token expired — reconnect required'
        return {
          ...result,
          connectionId,
          status,
          error: errorMessage,
          durationMs: Date.now() - startTimeMs,
        }
      }
      throw err
    }

    // STEP 3 — (window defined above)

    // STEP 4 — Insert sync_run record
    const { data: syncRun, error: syncRunInsertError } = await supabase
      .from('sync_runs')
      .insert({
        connection_id: freshConnection.id,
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
        connectionId,
        status,
        error: errorMessage,
        durationMs: Date.now() - startTimeMs,
      }
    }

    syncRunId = syncRun.id

    // STEP 5 — List calendars → upsert external_calendars
    const calendars = await withGoogleAuthRetry(supabase, freshConnection, fresh => {
      freshConnection = fresh
      return listCalendars(fresh)
    })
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

      eventsStaled += await retireMissingGoogleCalendars(
        supabase,
        userId,
        connectionId,
        new Set(calendars.map((calendar) => calendar.externalId)),
      )
    }

    // Respect per-calendar sync opt-outs (e.g. excluded holiday calendars)
    const disabledCalendarIds = await fetchDisabledCalendarIds(supabase, connectionId)
    const calendarIds = calendars
      .map((c) => c.externalId)
      .filter((id) => !disabledCalendarIds.has(id))
    const knownCalendarIds = new Set(calendarIds)

    // STEP 6 — Parse existing syncCursors
    let existingSyncCursors: Record<string, string> = {}
    const rawSyncCursor =
      typeof freshConnection.syncCursor === 'string' ? freshConnection.syncCursor.trim() : ''
    const looksJsonLike = rawSyncCursor.startsWith('{') || rawSyncCursor.startsWith('[')
    const legacySyncToken = rawSyncCursor.length > 0 && !looksJsonLike ? rawSyncCursor : null

    if (freshConnection.syncCursor) {
      try {
        const parsed = JSON.parse(freshConnection.syncCursor)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existingSyncCursors = Object.entries(parsed as Record<string, unknown>).reduce<Record<string, string>>(
            (acc, [calendarId, token]) => {
              if (typeof token === 'string') {
                const normalizedToken = token.trim()
                if (normalizedToken.length > 0) {
                  acc[calendarId] = normalizedToken
                }
              }
              return acc
            },
            {}
          )
        }
      } catch {
        existingSyncCursors = {}
      }
    }

    if (Object.keys(existingSyncCursors).length === 0 && legacySyncToken && calendarIds.length === 1) {
      existingSyncCursors[calendarIds[0]] = legacySyncToken
    }

    // Track which calendars are doing full sync (had no syncToken before)
    const fullSyncCalendars = new Set(
      calendarIds.filter((id) => !existingSyncCursors[id])
    )

    // STEP 7 — Fetch events with incremental sync
    let fetchResult
    try {
      fetchResult = await withGoogleAuthRetry(supabase, freshConnection, fresh => {
        freshConnection = fresh
        return listEvents(
          fresh,
          calendarIds,
          { start: windowStartDate, end: windowEndDate },
          existingSyncCursors
        )
      })
    } catch (err) {
      if (err instanceof Error && err.message === 'GOOGLE_AUTH_EXPIRED') {
        await supabase
          .from('calendar_integrations')
          .update({ status: 'expired' })
          .eq('id', freshConnection.id)

        status = 'failed'
        errorMessage = 'Google token expired during event fetch'
        return {
          ...result,
          connectionId,
          status,
          error: errorMessage,
          durationMs: Date.now() - startTimeMs,
        }
      }
      throw err
    }

    allEvents = await excludeCanonicalReplicaOccurrences(supabase, {
      userId,
      provider: 'google',
      events: fetchResult.events,
    })

    // STEP 8 — Upsert external_events
    const syncStartIso = new Date().toISOString()
    const upsertCounts = await upsertExternalEvents(supabase, allEvents)
    eventsInserted = upsertCounts.inserted
    eventsUpdated = upsertCounts.updated
    eventsUnchanged = upsertCounts.unchanged
    const changedExternalIds = upsertCounts.updatedExternalIds

    // STEP 9 — Mark cancelled events as stale
    for (const calId of Object.keys(fetchResult.cancelledByCalendar)) {
      const cancelledIds = fetchResult.cancelledByCalendar[calId]
      if (cancelledIds.length > 0) {
        const staledCount = await markCancelledEvents(supabase, userId, calId, cancelledIds)
        eventsStaled += staledCount
      }
    }

    // STEP 10 — Mark stale (full sync only)
    for (const calId of fullSyncCalendars) {
      const seenIdsForCalendar = allEvents
        .filter((e) => e.externalCalendarId === calId)
        .map((e) => e.externalEventId)

      if (seenIdsForCalendar.length > 0) {
        const staledCount = await markStaleEvents(
          supabase,
          userId,
          'google',
          seenIdsForCalendar,
          windowStartDate,
          windowEndDate,
          calId
        )
        eventsStaled += staledCount
      }
    }

    // STEP 10.5 — Reconcile changed external events
    if (changedExternalIds.length > 0) {
      const reconcileResult = await reconcileUpdatedEvents(supabase, userId, changedExternalIds)
      if (reconcileResult.errors.length > 0) {
        hadPartialError = true
        errorMessage = [errorMessage, reconcileResult.errors.join(' | ')].filter(Boolean).join(' | ')
      }
    }

    // STEP 11 — Propose new commitments for newly inserted external events
    const { data: newExternalRows, error: newExternalQueryError } = await supabase
      .from('external_events')
      .select('id, provider, external_calendar_id, external_event_id, all_day')
      .eq('user_id', userId)
      .eq('provider', 'google')
      .gte('created_at', syncStartIso)

    if (newExternalQueryError) {
      hadPartialError = true
      errorMessage = [errorMessage, `Failed to query new external events: ${newExternalQueryError.message}`]
        .filter((v): v is string => Boolean(v))
        .join(' | ')
    } else {
      const inputMap = new Map<string, NormalizedEvent>()
      for (const event of allEvents) {
        inputMap.set(eventKey(event), event)
      }

      // `.select('*')` on external_events degrades to never[] under the generated
      // Database type, which makes every field access below an error. Name the
      // shape we actually read instead of casting at each use site.
      type MirrorSourceRow = {
        id: string
        provider: string
        external_calendar_id: string | null
        external_event_id: string
        all_day: boolean | null
      }
      const externalRows = (newExternalRows ?? []) as unknown as MirrorSourceRow[]

      // Read once per sync, and only when something will actually be mirrored —
      // a run can mirror hundreds of events and this does not change between them.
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
          provider: externalEvent.provider as 'google',
          externalCalendarId: externalEvent.external_calendar_id ?? '',
          externalEventId: externalEvent.external_event_id,
        })

        const source = inputMap.get(key)
        if (!source) continue
        if ((source.status ?? '').toLowerCase() !== 'confirmed') continue
        // Holiday calendars stay unmirrored: they are shown directly from
        // external_events, and mirroring them creates duplicate (deletable)
        // holiday rows — and would fire a reminder for every public holiday.
        //
        // All-day events ARE mirrored now, because a user_events row is what
        // makes an event remindable, and an all-day event from Apple/Google is
        // exactly the case people expect to be reminded about. This does not
        // duplicate on the calendar: /api/unified/events drops the local copy of
        // any event linked via event_links and keeps the external one.
        if ((externalEvent.external_calendar_id ?? '').toLowerCase().includes('holiday')) continue

        const { data: createdUserEvent, error: userEventInsertError } = await supabase
          .from('user_events')
          .insert({
            user_id: userId,
            title: source.title,
            start_time: source.startTime,
            end_time: source.endTime,
            status: 'proposed',
            description: source.description,
            source: 'google',
            all_day: externalEvent.all_day ?? false,
          } as Record<string, unknown>)
          .select('id')
          .single()

        if (userEventInsertError || !createdUserEvent) {
          hadPartialError = true
          errorMessage = [errorMessage, `Failed to insert proposed user_event: ${userEventInsertError?.message ?? 'unknown'}`]
            .filter((v): v is string => Boolean(v))
            .join(' | ')
          continue
        }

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

        // Give the mirrored event the user's default reminder. Without this a
        // Google event syncs in perfectly and then never makes a sound, which is
        // the whole promise of using ScholarCal behind your existing calendar.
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
            source: 'google',
            reminder_schedule: null,
          },
        })

        await ingestAudits.record({
          user_id: userId,
          entity_type: 'external_event',
          entity_id: externalEvent.id,
          event_type: 'ingest',
          actor_type: 'system',
          subject_id: externalEvent.id,
          subject_table: 'external_events',
          payload: {
            title: source.title,
            source_type: source.sourceType,
            external_event_id: source.externalEventId,
          },
        })

        proposedCreated += 1
      }
      const auditErrors = await ingestAudits.finish()
      if (auditErrors.length) {
        hadPartialError = true
        errorMessage = [errorMessage, ...auditErrors].filter(Boolean).join(' | ')
      }
    }

    // STEP 12 — Update connection metadata
    const mergedSyncCursors =
      calendarIds.length === 0
        ? { ...existingSyncCursors }
        : calendarIds.reduce<Record<string, string>>((acc, calendarId) => {
            const existing = existingSyncCursors[calendarId]
            if (existing) {
              acc[calendarId] = existing
            }
            return acc
          }, {})

    const incomingSyncCursorEntries = Object.entries(fetchResult.syncCursors ?? {})
    if (calendarIds.length > 0 && incomingSyncCursorEntries.length === 0) {
      for (const calendarId of Object.keys(mergedSyncCursors)) {
        delete mergedSyncCursors[calendarId]
      }
    }

    for (const [calendarId, nextCursor] of incomingSyncCursorEntries) {
      if (!knownCalendarIds.has(calendarId)) continue
      if (typeof nextCursor !== 'string') continue
      const normalizedCursor = nextCursor.trim()
      if (!normalizedCursor) continue
      mergedSyncCursors[calendarId] = normalizedCursor
    }

    const { error: connectionUpdateError } = await supabase
      .from('calendar_integrations')
      .update({
        last_sync_at: new Date().toISOString(),
        sync_cursor: JSON.stringify(mergedSyncCursors),
        status: 'active',
      })
      .eq('id', freshConnection.id)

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
    errorMessage = integrationErrorMessage(error, 'Unhandled Google sync error')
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

  return result
}
