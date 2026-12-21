import { calendarIntegrations } from './calendarIntegrationTable'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { ExistingMirrorLinks } from './existingMirrorLinks'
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
  getMicrosoftConnection,
  ensureFreshToken,
  listCalendars,
  listEvents,
  markCancelledEvents,
} from '@/lib/integrations/microsoft'
import { listMicrosoftBookingsEvents } from '@/lib/integrations/microsoftBookings'
import { reconcileUpdatedEvents } from '@/lib/integrations/reconciliation'
import { integrationErrorMessage } from '@/lib/integrations/errorMessage'
import { excludeCanonicalReplicaOccurrences } from '@/lib/integrations/replicaProjectionFilter'
import {
  applyDefaultRemindersToSyncedEvent,
  loadReminderDefaults,
} from '@/lib/notifications/defaultReminders'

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

export function isSupportedMicrosoftSyncCursor(value: string): boolean {
  return value.includes('/calendarView/delta')
}

export async function runMicrosoftSync(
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
  let syncedToken = ''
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
    const connection = await getMicrosoftConnection(supabase, userId)
    if (!connection) {
      status = 'failed'
      errorMessage = 'No active Microsoft connection found'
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
      if (err instanceof Error && err.message === 'MICROSOFT_AUTH_EXPIRED') {
        status = 'failed'
        errorMessage = 'Microsoft token expired — reconnect required'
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
    syncedToken = freshConnection.accessToken
    const calendars = await listCalendars(freshConnection)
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

    // Respect per-calendar sync opt-outs (e.g. excluded holiday calendars)
    const disabledCalendarIds = await fetchDisabledCalendarIds(supabase, connectionId)
    const syncableCalendars = calendars.filter((c) => !disabledCalendarIds.has(c.externalId))
    const calendarIds = syncableCalendars.map((c) => c.externalId)

    // Diagnostic: log discovered calendars
    console.log(`[microsoft-sync] Found ${calendars.length} calendars (${syncableCalendars.length} syncable): ${calendars.map(c => `"${c.name}" (primary=${c.isPrimary})`).join(', ')}`)

    // STEP 6 — Parse existing syncCursors (deltaLinks for Microsoft)
    let existingSyncCursors: Record<string, string> = {}
    if (freshConnection.syncCursor) {
      try {
        const parsed = JSON.parse(freshConnection.syncCursor)
        if (parsed && typeof parsed === 'object') {
          existingSyncCursors = Object.entries(parsed as Record<string, unknown>).reduce<Record<string, string>>(
            (acc, [calendarId, token]) => {
              if (
                typeof token === 'string'
                && token.trim().length > 0
                && isSupportedMicrosoftSyncCursor(token)
              ) {
                acc[calendarId] = token
              } else if (typeof token === 'string' && token.trim().length > 0) {
                console.warn(
                  `[microsoft-sync] Discarding legacy sync cursor for calendar ${calendarId.slice(0, 12)}…`
                )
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

    // Track which calendars are doing full sync (had no deltaLink before)
    const fullSyncCalendars = new Set(
      calendarIds.filter((id) => !existingSyncCursors[id])
    )

    // STEP 7 — Fetch events with incremental sync (delta queries)
    const fetchResult = await listEvents(
      freshConnection,
      syncableCalendars,
      { start: windowStartDate, end: windowEndDate },
      existingSyncCursors
    )

    allEvents = fetchResult.events

    if (fetchResult.errors.length > 0) {
      hadPartialError = true
      errorMessage = [errorMessage, ...fetchResult.errors].filter(Boolean).join(' | ')
    }

    // STEP 7.5 — Best-effort Microsoft Bookings ingestion
    try {
      const bookings = await listMicrosoftBookingsEvents(freshConnection, { start: windowStartDate, end: windowEndDate })
      if (bookings.events.length > 0) {
        allEvents = [...allEvents, ...bookings.events]
      }
      if (bookings.errors.length > 0) {
        hadPartialError = true
        errorMessage = [errorMessage, ...bookings.errors].filter(Boolean).join(' | ')
      }
    } catch (err) {
      hadPartialError = true
      errorMessage = [errorMessage, err instanceof Error ? `Bookings ingest failed: ${err.message}` : 'Bookings ingest failed']
        .filter(Boolean)
        .join(' | ')
    }

    allEvents = await excludeCanonicalReplicaOccurrences(supabase, {
      userId,
      provider: 'microsoft',
      events: allEvents,
    })

    // Diagnostic: log fetched events summary
    const eventsByCalendar: Record<string, string[]> = {}
    for (const e of allEvents) {
      const cal = calendars.find(c => c.externalId === e.externalCalendarId)?.name ?? e.externalCalendarId.slice(0, 20)
      if (!eventsByCalendar[cal]) eventsByCalendar[cal] = []
      eventsByCalendar[cal].push(`"${e.title}" (${e.startTime.slice(0, 16)})`)
    }
    for (const calendar of calendars) {
      const evts = eventsByCalendar[calendar.name] ?? []
      console.log(
        `[microsoft-sync] Calendar "${calendar.name}": ${evts.length} events`
        + (evts.length > 0
          ? ` — ${evts.slice(0, 5).join(', ')}${evts.length > 5 ? ` ...+${evts.length - 5} more` : ''}`
          : '')
      )
    }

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
          'microsoft',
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
    // Only query events actually inserted this sync (created_at >= syncStartIso).
    // With the fixed upsert, existing rows keep their original created_at.
    const { data: newExternalRows, error: newExternalQueryError } = await supabase
      .from('external_events')
      .select('id, provider, external_calendar_id, external_event_id, all_day')
      .eq('user_id', userId)
      .eq('provider', 'microsoft')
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
          provider: externalEvent.provider as 'microsoft',
          externalCalendarId: externalEvent.external_calendar_id,
          externalEventId: externalEvent.external_event_id,
        })

        const source = inputMap.get(key)
        if (!source) continue

        // Holiday calendars stay unmirrored: they render straight from
        // external_events, and mirroring them would both duplicate rows and fire
        // a reminder for every public holiday.
        //
        // All-day events ARE mirrored, because a user_events row is what makes an
        // event remindable and an all-day Outlook event is exactly the case people
        // expect to be reminded about. /api/unified/events drops the local copy of
        // anything linked via event_links, so this does not duplicate on screen.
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
            source: 'microsoft',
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

        // Give the mirrored event the user's default reminder — without this an
        // Outlook event syncs in perfectly and then never makes a sound.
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
            source: 'microsoft',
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
    const { error: connectionUpdateError } = await calendarIntegrations(supabase)
      .update({
        last_sync_at: new Date().toISOString(),
        // Keep Microsoft sync deterministic and avoid reusing fragile/legacy delta tokens.
        sync_cursor: null,
        last_sync_error: null,
      })
      .eq('id', freshConnection.id).eq('status', 'active').eq('access_token', syncedToken)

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
    errorMessage = integrationErrorMessage(error, 'Unhandled Microsoft sync error')
    if (syncedToken && error instanceof Error && error.message === 'MICROSOFT_AUTH_EXPIRED') {
      const { error: writeError } = await calendarIntegrations(supabase)
        .update({ status: 'expired', last_sync_error: 'MICROSOFT_AUTH_EXPIRED' })
        .eq('id', connectionId).eq('access_token', syncedToken).eq('status', 'active')
      errorMessage = writeError ? 'Could not save Outlook reconnect status' : 'Microsoft token expired — reconnect required'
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

  return result
}
