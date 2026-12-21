import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

export type ExternalCalendarRecord = {
  id: string
  userId: string
  connectionId: string
  externalId: string
  contextCode: string
  name: string
  color: string | null
  isPrimary: boolean
  isReadOnly: boolean
  createdAt: string
  updatedAt: string
}

export type NormalizedEvent = {
  provider: 'canvas' | 'google' | 'apple' | 'microsoft' | 'caldav'
  externalCalendarId: string
  externalEventId: string
  sourceType: 'event' | 'assignment'
  title: string
  description: string | null
  location: string | null
  startTime: string
  endTime: string
  allDay: boolean
  timezone: string
  status: string
  sourceMetadata: Record<string, unknown>
  contentHash: string
  lastSeenAt: string
  isStale: boolean
  userId: string
  createdAt: string
  updatedAt: string
}

export type ConferencingResult = {
  type: 'meet' | 'zoom' | 'teams' | 'none'
  conferenceLink: string | null
  conferenceId: string | null
  conferenceHostLink: string | null
  conferenceMetadata: Record<string, unknown>
  status: 'success' | 'pending' | 'failed'
  error: string | null
}

export type MicrosoftConnection = {
  id: string
  userId: string
  accessToken: string
  refreshToken: string | null
  tokenExpiresAt: string | null
  syncCursor: string | null
  tenantId: string | null
}

export type CanvasFetchDiagnostics = {
  calendar_events?: {
    forbidden_course_ids?: number[]
    forbidden_context_codes?: string[]
  }
  assignments?: {
    forbidden_course_ids?: number[]
  }
}

export type SyncResult = {
  connectionId: string
  status: 'success' | 'partial' | 'failed'
  eventsInserted: number
  eventsUpdated: number
  eventsUnchanged: number
  eventsStaled: number
  proposedCreated: number
  error: string | null
  diagnostics?: {
    canvas?: CanvasFetchDiagnostics
  }
  windowStart: string
  windowEnd: string
  durationMs: number
}

type ContentHashPayload = {
  title: string
  startTime: string
  endTime: string
  status: string
  sourceMetadata: Record<string, unknown>
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

function quotePostgrestStrings(values: string[]): string {
  return values
    .map((value) => `"${value.replace(/"/g, '\\"')}"`)
    .join(',')
}

/** Map camelCase ExternalCalendarRecord to snake_case DB columns */
export function toExternalCalendarRow(cal: ExternalCalendarRecord) {
  return {
    id: cal.id,
    user_id: cal.userId,
    connection_id: cal.connectionId,
    external_id: cal.externalId,
    context_code: cal.contextCode,
    name: cal.name,
    color: cal.color,
    is_primary: cal.isPrimary,
    is_read_only: cal.isReadOnly,
    created_at: cal.createdAt,
    updated_at: cal.updatedAt,
  }
}

// Discovery creates fresh UUIDs each run. Sending those on conflict would
// replace calendar IDs that existing bookings and event replicas reference.
export function calendarDiscoveryRow(calendar: ExternalCalendarRecord) {
  const { id: _id, created_at: _created, ...row } = toExternalCalendarRow(calendar)
  return row
}

export function buildContentHash(event: ContentHashPayload): string {
  const payload = JSON.stringify({
    title: event.title,
    startTime: event.startTime,
    endTime: event.endTime,
    status: event.status,
    sourceMetadata: event.sourceMetadata,
  })
  return createHash('md5').update(payload).digest('hex')
}

type ExternalEventRow = ReturnType<typeof toExternalEventRow>

function toExternalEventRow(event: NormalizedEvent, now: string) {
  return {
    provider: event.provider,
    user_id: event.userId,
    external_calendar_id: event.externalCalendarId,
    external_event_id: event.externalEventId,
    source_type: event.sourceType,
    title: event.title,
    description: event.description,
    location: event.location,
    start_time: event.startTime,
    end_time: event.endTime,
    all_day: event.allDay,
    timezone: event.timezone,
    status: event.status,
    source_metadata: event.sourceMetadata,
    content_hash: event.contentHash,
    last_seen_at: event.lastSeenAt,
    is_stale: event.isStale,
    created_at: event.createdAt,
    updated_at: now,
  }
}

export async function upsertExternalEvents(
  supabase: SupabaseClient<Database>,
  events: NormalizedEvent[]
): Promise<{ inserted: number; updated: number; unchanged: number; updatedExternalIds: string[] }> {
  if (events.length === 0) {
    return { inserted: 0, updated: 0, unchanged: 0, updatedExternalIds: [] }
  }

  let inserted = 0
  let updated = 0
  let unchanged = 0
  const updatedExternalIds: string[] = []
  const batches = chunkArray(events, 50)

  for (const batch of batches) {
    if (batch.length === 0) continue

    const orFilters = batch
      .map((event) =>
        `and(user_id.eq.${event.userId},provider.eq.${event.provider},external_calendar_id.eq.${event.externalCalendarId},external_event_id.eq.${event.externalEventId})`
      )
      .join(',')

    const { data: existingRows, error: existingError } = await supabase
      .from('external_events')
      .select('id, user_id, provider, external_calendar_id, external_event_id, content_hash')
      .or(orFilters)

    if (existingError) throw existingError

    const existingMap = new Map<string, { hash: string | null; id: string }>()
    for (const row of existingRows ?? []) {
      const key = `${row.user_id}|${row.provider}|${row.external_calendar_id}|${row.external_event_id}`
      existingMap.set(key, { hash: row.content_hash ?? null, id: row.id })
    }

    const now = new Date().toISOString()
    const newRows: ExternalEventRow[] = []
    const existingRowsPayload: Omit<ExternalEventRow, 'created_at'>[] = []
    for (const event of batch) {
      const key = `${event.userId}|${event.provider}|${event.externalCalendarId}|${event.externalEventId}`
      const existing = existingMap.get(key)
      const row = toExternalEventRow(event, now)
      if (!existing) {
        inserted += 1
        newRows.push(row)
        continue
      }
      if (existing.hash === event.contentHash) {
        unchanged += 1
      } else {
        updated += 1
        updatedExternalIds.push(existing.id)
      }
      // created_at is left out on purpose: sync workers find "newly inserted"
      // rows with created_at >= syncStart, so re-stamping existing rows made
      // every sync re-read the whole window (a large share of DB egress).
      const { created_at: _createdAt, ...rest } = row
      existingRowsPayload.push(rest)
    }

    // Two upserts: PostgREST fills keys missing from a mixed bulk payload with
    // null, which would wipe created_at on the existing rows.
    for (const payload of [newRows, existingRowsPayload]) {
      if (payload.length === 0) continue
      const { error: upsertError } = await supabase
        .from('external_events')
        .upsert(payload, {
          onConflict: 'user_id,provider,external_calendar_id,external_event_id',
          ignoreDuplicates: false,
        })
      if (upsertError) throw upsertError
    }
  }

  return { inserted, updated, unchanged, updatedExternalIds }
}

/**
 * Calendars the user has excluded from sync (external_calendars.sync_enabled
 * = false), e.g. a provider's holiday calendar. Best-effort: a lookup failure
 * returns an empty set so sync proceeds with everything.
 */
export async function fetchDisabledCalendarIds(
  supabase: SupabaseClient<Database>,
  connectionId: string,
): Promise<Set<string>> {
  const { data, error } = await (supabase as any)
    .from('external_calendars')
    .select('external_id')
    .eq('connection_id', connectionId)
    .eq('sync_enabled', false)

  if (error) return new Set()
  return new Set(
    (data ?? [])
      .map((row: { external_id: string | null }) => row.external_id)
      .filter((id: string | null): id is string => typeof id === 'string'),
  )
}

export async function markStaleEvents(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: 'canvas' | 'google' | 'apple' | 'microsoft' | 'caldav',
  seenEventIds: string[],
  windowStart: Date,
  windowEnd: Date,
  externalCalendarId?: string
): Promise<number> {
  if (seenEventIds.length === 0) return 0

  let query = supabase
    .from('external_events')
    .update({ is_stale: true, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('provider', provider)
    .gte('start_time', windowStart.toISOString())
    .lte('start_time', windowEnd.toISOString())
    .eq('is_stale', false)
    .not('external_event_id', 'in', `(${quotePostgrestStrings(seenEventIds)})`)

  if (externalCalendarId) {
    query = query.eq('external_calendar_id', externalCalendarId)
  }

  const { data, error } = await query.select('id')

  if (error) throw error

  return data?.length ?? 0
}
