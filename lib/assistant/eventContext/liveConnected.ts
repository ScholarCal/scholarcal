import type { SupabaseClient } from '@supabase/supabase-js'
import * as google from '@/lib/integrations/google'
import * as microsoft from '@/lib/integrations/microsoft'
import { withGoogleAuthRetry } from '@/lib/integrations/googleAuthRetry'
import type { NormalizedEvent } from '@/lib/integrations/types'
import { excludeCanonicalReplicaOccurrences } from '@/lib/integrations/replicaProjectionFilter'
import { ACTIVE_EVENT_FILTER } from '../relevantEvents'
import { ConnectedCalendarEventReader, type ConnectedEventRow } from './connectedCalendarReader'
import type { EventSpan } from './types'

const DAY = 86_400_000
type Span = Pick<EventSpan, 'startIso' | 'endIso'>
type Provider = 'google' | 'microsoft'
type Calendar = { connection_id: string; external_id: string; is_primary: boolean; calendar_integrations: { provider: Provider } }

export function outsideSync(span: Span, now: Date) {
  return Date.parse(span.startIso) < +now - 30 * DAY || Date.parse(span.endIso) > +now + 120 * DAY
}

async function fetchProvider(db: SupabaseClient, userId: string, provider: Provider, calendars: Calendar[], span: Span) {
  // Allow for all-day events whose provider timezone differs from the owner's.
  const window = { start: new Date(Date.parse(span.startIso) - DAY), end: new Date(Date.parse(span.endIso) + DAY) }
  if (provider === 'google') {
    const connection = await google.getGoogleConnection(db, userId)
    if (!connection || calendars.some(c => c.connection_id !== connection.id)) throw new Error('Google unavailable')
    const result = await withGoogleAuthRetry(db, connection, fresh =>
      google.listEvents(fresh, calendars.map(c => c.external_id), window, {}, true))
    return result.events
  }
  const connection = await microsoft.getMicrosoftConnection(db, userId)
  if (!connection || calendars.some(c => c.connection_id !== connection.id)) throw new Error('Microsoft unavailable')
  const fresh = await microsoft.ensureFreshToken(db, connection)
  const result = await microsoft.listEvents(fresh, calendars.map(c => ({
    externalId: c.external_id, isPrimary: c.is_primary === true,
  })), window, {}, true)
  if (result.errors.length) throw new Error('Microsoft calendar unavailable')
  return result.events
}

// Map provider identities to stored UUIDs for event_links. Outgoing replicas can
// exist before a sync has created the matching external_events row.
async function liveRows(db: SupabaseClient, userId: string, provider: Provider, events: NormalizedEvent[]) {
  const rows = new Map<string, ConnectedEventRow>()
  const key = (calendar: string, id: string) => JSON.stringify([provider, calendar, id])
  for (let i = 0; i < events.length; i += 25) {
    const batch = await excludeCanonicalReplicaOccurrences(db, { userId, provider, events: events.slice(i, i + 25) })
    if (!batch.length) continue
    const ids = batch.map(event => event.externalEventId)
    const [stored, replicas] = await Promise.all([
      db.from('external_events').select('id,external_calendar_id,external_event_id')
        .eq('user_id', userId).eq('provider', provider).in('external_event_id', ids),
      db.from('event_replicas').select('external_calendar_id,external_event_id').neq('state', 'deleted')
        .eq('user_id', userId).eq('provider', provider).in('external_event_id', ids),
    ])
    if (stored.error || replicas.error) throw stored.error ?? replicas.error
    const mirrored = new Set(replicas.data.map(row => key(row.external_calendar_id, row.external_event_id)))
    const existing = new Map(stored.data.map(row => [key(row.external_calendar_id, row.external_event_id), row.id]))
    for (const event of batch) {
      const identity = key(event.externalCalendarId, event.externalEventId)
      if (mirrored.has(identity) || event.isStale || ['canceled', 'cancelled'].includes(event.status?.toLowerCase())) continue
      rows.set(identity, {
        id: existing.get(identity) ?? 'live:' + identity, provider, title: event.title, location: event.location,
        start_time: event.startTime, end_time: event.endTime, all_day: event.allDay,
      })
    }
  }
  return [...rows.values()]
}

export function createConnectedReader(db: SupabaseClient, userId: string, timezone: string, now: Date, report: (source: string) => void) {
  // The free-time finder reads a padded span before event selection. Reuse its
  // successful result within this request to avoid a second provider round trip.
  const completed: Array<{ span: Span; rows: ConnectedEventRow[] }> = []
  return new ConnectedCalendarEventReader(
    () => db.from('external_events')
      .select('id,provider,external_calendar_id,title,location,start_time,end_time,all_day')
      .eq('user_id', userId).eq('is_stale', false).or(ACTIVE_EVENT_FILTER)
      .in('provider', ['google', 'microsoft', 'canvas']),
    {
      async mirrored(ids) {
        const result = new Set<string>()
        for (let i = 0; i < ids.length; i += 100) {
          // UUIDs come exclusively from owner-scoped external_events queries.
          const { data, error } = await db.from('event_links').select('external_event_id')
            .in('external_event_id', ids.slice(i, i + 100))
          if (error) throw error
          for (const row of data ?? []) result.add(row.external_event_id)
        }
        return result
      },
    },
    {
      timezone,
      async live(span, stored) {
        if (!outsideSync(span, now)) return stored
        const previous = completed.find(entry => entry.span.startIso <= span.startIso && entry.span.endIso >= span.endIso)
        if (previous) return previous.rows
        const { data, error } = await db.from('external_calendars')
          .select('connection_id,external_id,is_primary,calendar_integrations!inner(provider,status)')
          .eq('user_id', userId).eq('sync_enabled', true)
          .in('calendar_integrations.status', ['active', 'expired'])
          .in('calendar_integrations.provider', ['google', 'microsoft'])
        if (error) { report('calendar list'); return stored }
        const calendars = (data ?? []) as unknown as Calendar[]
        let rows = stored
        let partial = false
        for (const provider of ['google', 'microsoft'] as const) {
          const enabled = calendars.filter(c => c.calendar_integrations.provider === provider)
          if (!enabled.length) continue
          try {
            const events = await fetchProvider(db, userId, provider, enabled, span)
            const fresh = await liveRows(db, userId, provider, events)
            const replaced = new Set(enabled.map(c => c.external_id))
            rows = rows.filter(r => r.provider !== provider || !replaced.has(r.external_calendar_id ?? '')).concat(fresh)
          } catch {
            partial = true
            report(provider)
          }
        }
        if (!partial) completed.push({ span, rows })
        return rows
      },
    },
  )
}
