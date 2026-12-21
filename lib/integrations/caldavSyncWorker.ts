import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { discoverCalDavCalendars, ensureFreshToken, getCalDavConnection, listEvents } from '@/lib/integrations/caldav'
import {
  fetchDisabledCalendarIds,
  markStaleEvents,
  toExternalCalendarRow,
  upsertExternalEvents,
  type SyncResult,
} from '@/lib/integrations/types'
import { integrationErrorMessage } from '@/lib/integrations/errorMessage'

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

export async function runCalDavSync(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<SyncResult> {
  const startTimeMs = Date.now()
  const windowStartDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const windowEndDate = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000)
  const windowStart = windowStartDate.toISOString()
  const windowEnd = windowEndDate.toISOString()

  const result = emptyResult(windowStart, windowEnd)

  try {
    const connection = await getCalDavConnection(supabase, userId)
    if (!connection) {
      return {
        ...result,
        status: 'failed',
        error: 'No active CalDAV connection found',
        durationMs: Date.now() - startTimeMs,
      }
    }

    result.connectionId = connection.id
    const freshConnection = await ensureFreshToken(supabase, connection)

    const discovery = await discoverCalDavCalendars(freshConnection)
    const now = new Date().toISOString()

    const { error: integrationUpdateError } = await supabase
      .from('calendar_integrations')
      .update({
        status: 'active',
        last_sync_at: now,
        provider_metadata: {
          principalUrl: discovery.principalUrl,
          calendarHomeUrl: discovery.calendarHomeUrl,
          displayName: connection.displayName,
        },
      })
      .eq('id', connection.id)

    if (integrationUpdateError) {
      throw new Error(`Failed to update CalDAV connection metadata: ${integrationErrorMessage(integrationUpdateError)}`)
    }

    if (discovery.calendars.length > 0) {
      const { error: upsertCalendarsError } = await supabase
        .from('external_calendars')
        .upsert(
          discovery.calendars.map((calendar) => ({
            ...toExternalCalendarRow(calendar),
            updated_at: now,
          })),
          { onConflict: 'connection_id,external_id', ignoreDuplicates: false },
        )

      if (upsertCalendarsError) {
        throw new Error(`Failed to upsert CalDAV calendars: ${integrationErrorMessage(upsertCalendarsError)}`)
      }
    }

    const disabledCalendarIds = await fetchDisabledCalendarIds(supabase, connection.id)
    const syncableCalendars = discovery.calendars.filter((calendar) => !disabledCalendarIds.has(calendar.externalId))

    let eventsInserted = 0
    let eventsUpdated = 0
    let eventsUnchanged = 0
    let eventsStaled = 0
    for (const calendar of syncableCalendars) {
      const events = await listEvents(freshConnection, [calendar.externalId], { start: windowStartDate, end: windowEndDate })
      const counts = await upsertExternalEvents(supabase, events)
      eventsInserted += counts.inserted
      eventsUpdated += counts.updated
      eventsUnchanged += counts.unchanged
      eventsStaled += await markStaleEvents(
        supabase,
        userId,
        'caldav',
        events.map((event) => event.externalEventId),
        windowStartDate,
        windowEndDate,
        calendar.externalId,
      )
    }

    return {
      connectionId: connection.id,
      status: 'success',
      eventsInserted,
      eventsUpdated,
      eventsUnchanged,
      eventsStaled,
      proposedCreated: 0,
      error: null,
      windowStart,
      windowEnd,
      durationMs: Date.now() - startTimeMs,
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CalDAV sync failed'
    const authExpired = message === 'CALDAV_AUTH_EXPIRED'
    if (authExpired && result.connectionId) {
      await supabase
        .from('calendar_integrations')
        .update({ status: 'expired' })
        .eq('id', result.connectionId)
    }
    return {
      ...result,
      status: 'failed',
      error: integrationErrorMessage(error, 'CalDAV sync failed'),
      durationMs: Date.now() - startTimeMs,
    }
  }
}
