import { calendarIntegrations } from '@/lib/integrations/calendarIntegrationTable'
import { rejectedGrant } from './calendarHealth'
import { providerAttendees } from '@/lib/calendar/participants'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { retryWithBackoff } from '@/lib/utils/retry'
import { normalizeTimezone } from '@/lib/utils/timezone'
import {
  buildContentHash,
  type ConferencingResult,
  type ExternalCalendarRecord,
  type NormalizedEvent,
} from '@/lib/integrations/types'

export type { ExternalCalendarRecord, NormalizedEvent } from '@/lib/integrations/types'
export { buildContentHash } from '@/lib/integrations/types'

const GOOGLE_API_BASE = 'https://www.googleapis.com/calendar/v3'
const MAX_CALENDAR_LIST_PAGES = 10
const MAX_EVENT_PAGES = 20
const MAX_CONCURRENT_CALENDARS = 10

export type GoogleConnection = {
  id: string
  userId: string
  accessToken: string
  refreshToken: string | null
  tokenExpiresAt: string | null
  syncCursor: string | null
}

type GoogleCalendarListItem = {
  id: string
  summary: string
  backgroundColor?: string
  primary?: boolean
  accessRole: string
}

type GoogleCalendarListResponse = {
  items?: GoogleCalendarListItem[]
  nextPageToken?: string
}

type GoogleEventDateTime = {
  dateTime?: string
  date?: string
  timeZone?: string
}

type GoogleEventItem = {
  id: string
  summary?: string
  description?: string
  location?: string
  status?: string
  transparency?: string
  start?: GoogleEventDateTime
  end?: GoogleEventDateTime
  htmlLink?: string
  recurringEventId?: string
  organizer?: { email?: string }
  attendees?: Array<{ email?: string; responseStatus?: string }>
  conferenceData?: Record<string, unknown>
}

type GoogleEventsResponse = {
  items?: GoogleEventItem[]
  nextPageToken?: string
  nextSyncToken?: string
  timeZone?: string
}

export type GoogleEventWritePayload = {
  title: string
  startTime: string
  endTime: string
  description?: string | null
  location?: string | null
  allDay?: boolean
  timezone?: string
  attendees?: string[]
  addMeet?: boolean
  reminderMinutes?: number[]
  colorId?: string
  recurrenceRule?: string | null
  /** Stable command-scoped key used to make provider creation replay-safe. */
  idempotencyKey?: string
}

export type GoogleEventWriteResult = {
  googleEventId: string
  htmlLink: string
  calendarId: string
  conferencing: ConferencingResult
}

export type ListEventsResult = {
  events: NormalizedEvent[]
  syncCursors: Record<string, string>
  cancelledByCalendar: Record<string, string[]>
}

export type ProviderBusyWindow = {
  calendarId: string
  start: string
  end: string
}

export type GoogleAvailabilityResult = {
  busy: ProviderBusyWindow[]
  retiredCalendarIds: string[]
}

type GoogleFreeBusyResponse = {
  calendars?: Record<string, {
    busy?: Array<{ start?: string; end?: string }>
    errors?: unknown[]
  }>
}

type AvailabilityWindow = { start: Date; end: Date }

// PROTECTED SURFACE — do not change this without doing X.
// Invariant: every availability-enabled Google calendar is verified live;
// an item-level FreeBusy error may use the isolated Events fallback, but an
// unresolved calendar must block and no external calendar ID may escape in
// public diagnostics.
// Governing requirement(s): AVL-001, AVL-002, AVL-005, AVL-007, AVL-008
// (docs/spec/calendar-scheduling.md)
// Regression tests: lib/integrations/google.test.ts,
// lib/scheduling/liveAvailability.test.ts,
// app/api/assistant/workflow/[id]/route.test.ts
// If behavior must change: follow docs/spec/MASTER_SPEC.md section 11 —
// amend the requirement, update acceptance-matrix.md, then capabilities.yaml.

/**
 * Encapsulates Google's two live availability capabilities behind one
 * fail-closed boundary. FreeBusy is the preferred batch path; an item-level
 * FreeBusy failure is isolated and verified through a metadata-minimizing
 * Events overlap query instead of poisoning successful sibling calendars.
 */
export class GoogleAvailabilityClient {
  constructor(private readonly fetcher: typeof fetch = fetch) {}

  async query(
    connection: GoogleConnection,
    calendarIds: string[],
    window: AvailabilityWindow,
  ): Promise<ProviderBusyWindow[]> {
    return (await this.queryDetailed(connection, calendarIds, window)).busy
  }

  async queryDetailed(
    connection: GoogleConnection,
    calendarIds: string[],
    window: AvailabilityWindow,
  ): Promise<GoogleAvailabilityResult> {
    if (calendarIds.length === 0) return { busy: [], retiredCalendarIds: [] }

    const body = await this.queryBatch(connection, calendarIds, window)
    const busy: ProviderBusyWindow[] = []
    const fallbackCalendarIds: string[] = []

    for (const calendarId of calendarIds) {
      const calendar = body.calendars?.[calendarId]
      if (!calendar || (calendar.errors?.length ?? 0) > 0) {
        fallbackCalendarIds.push(calendarId)
        continue
      }

      const intervals = calendar.busy ?? []
      const hasInvalidInterval = intervals.some((interval) => {
        if (!interval.start || !interval.end) return true
        const startMs = Date.parse(interval.start)
        const endMs = Date.parse(interval.end)
        return !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs
      })
      if (hasInvalidInterval) {
        fallbackCalendarIds.push(calendarId)
        continue
      }

      for (const interval of intervals) {
        busy.push({ calendarId, start: interval.start!, end: interval.end! })
      }
    }

    if (fallbackCalendarIds.length === 0) return { busy, retiredCalendarIds: [] }

    const fallbacks = await Promise.all(fallbackCalendarIds.map(async (calendarId) => {
      try {
        return {
          state: 'verified' as const,
          calendarId,
          busy: await this.queryCalendarEvents(connection, calendarId, window),
        }
      } catch (error) {
        if (error instanceof Error && error.message === 'GOOGLE_AUTH_EXPIRED') throw error
        if (error instanceof Error && error.message === 'GOOGLE_API_ERROR:404') {
          return { state: 'not_found' as const, calendarId, busy: [] }
        }
        return { state: 'failed' as const, calendarId, busy: [] }
      }
    }))

    let unresolvedCount = fallbacks.filter((result) => result.state === 'failed').length
    const retiredCalendarIds: string[] = []
    const notFound = fallbacks.filter((result) => result.state === 'not_found')

    if (notFound.length > 0) {
      try {
        const currentCalendarIds = await this.queryCurrentCalendarIds(connection)
        for (const fallback of notFound) {
          if (currentCalendarIds.has(fallback.calendarId)) unresolvedCount += 1
          else retiredCalendarIds.push(fallback.calendarId)
        }
      } catch (error) {
        if (error instanceof Error && error.message === 'GOOGLE_AUTH_EXPIRED') throw error
        unresolvedCount += notFound.length
      }
    }

    if (unresolvedCount > 0) {
      // Calendar identifiers are intentionally excluded from both logs and the
      // thrown error: availability diagnostics must not leak private IDs.
      console.warn('[google.availability] provider-equivalent fallback failed', {
        unresolvedCalendarCount: unresolvedCount,
      })
      throw new Error(`GOOGLE_AVAILABILITY_CALENDARS_UNVERIFIED:${unresolvedCount}`)
    }

    for (const fallback of fallbacks) {
      if (fallback.state === 'verified') busy.push(...fallback.busy)
    }
    return { busy, retiredCalendarIds }
  }

  private async queryBatch(
    connection: GoogleConnection,
    calendarIds: string[],
    window: AvailabilityWindow,
  ): Promise<GoogleFreeBusyResponse> {
    const res = await this.fetcher(`${GOOGLE_API_BASE}/freeBusy`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${connection.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        timeMin: window.start.toISOString(),
        timeMax: window.end.toISOString(),
        items: calendarIds.map((id) => ({ id })),
      }),
    })
    if (res.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
    if (!res.ok) throw new Error(`GOOGLE_FREEBUSY_ERROR:${res.status}`)
    return res.json() as Promise<GoogleFreeBusyResponse>
  }

  private async queryCalendarEvents(
    connection: GoogleConnection,
    calendarId: string,
    window: AvailabilityWindow,
  ): Promise<ProviderBusyWindow[]> {
    const busy: ProviderBusyWindow[] = []
    let pageToken: string | undefined
    let pagesFetched = 0

    do {
      if (pagesFetched >= MAX_EVENT_PAGES) {
        throw new Error('GOOGLE_AVAILABILITY_PAGE_LIMIT')
      }
      pagesFetched += 1

      const params = new URLSearchParams({
        singleEvents: 'true',
        timeMin: window.start.toISOString(),
        timeMax: window.end.toISOString(),
        orderBy: 'startTime',
        maxResults: '2500',
        fields: 'nextPageToken,timeZone,items(status,transparency,start,end)',
      })
      if (pageToken) params.set('pageToken', pageToken)

      const encodedCalendarId = encodeURIComponent(calendarId)
      const url = `${GOOGLE_API_BASE}/calendars/${encodedCalendarId}/events?${params.toString()}`
      const data = await retryWithBackoff(async () => {
        const res = await this.fetcher(url, {
          headers: { Authorization: `Bearer ${connection.accessToken}` },
        })
        if (res.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
        if (!res.ok) throw new Error(`GOOGLE_API_ERROR:${res.status}`)
        return res.json() as Promise<GoogleEventsResponse>
      })

      for (const event of data.items ?? []) {
        const status = (event.status ?? 'confirmed').toLowerCase()
        if (
          status === 'cancelled'
          || status === 'canceled'
          || event.transparency === 'transparent'
        ) {
          continue
        }
        if (!event.start || !event.end) throw new Error('GOOGLE_AVAILABILITY_EVENT_INVALID')

        const start = this.availabilityInstant(event.start, data.timeZone)
        const end = this.availabilityInstant(event.end, data.timeZone)
        const startMs = start ? Date.parse(start) : Number.NaN
        const endMs = end ? Date.parse(end) : Number.NaN
        if (
          !start
          || !end
          || !Number.isFinite(startMs)
          || !Number.isFinite(endMs)
          || startMs >= endMs
        ) {
          throw new Error('GOOGLE_AVAILABILITY_EVENT_INVALID')
        }
        busy.push({ calendarId, start, end })
      }

      pageToken = data.nextPageToken
    } while (pageToken)

    return busy
  }

  private async queryCurrentCalendarIds(connection: GoogleConnection): Promise<Set<string>> {
    const calendarIds = new Set<string>()
    let pageToken: string | undefined
    let pagesFetched = 0

    do {
      if (pagesFetched >= MAX_CALENDAR_LIST_PAGES) {
        throw new Error('GOOGLE_AVAILABILITY_CALENDAR_LIST_PAGE_LIMIT')
      }
      pagesFetched += 1

      const params = new URLSearchParams({
        minAccessRole: 'reader',
        showHidden: 'false',
        maxResults: '250',
        fields: 'nextPageToken,items(id)',
      })
      if (pageToken) params.set('pageToken', pageToken)

      const data = await retryWithBackoff(async () => {
        const res = await this.fetcher(`${GOOGLE_API_BASE}/users/me/calendarList?${params.toString()}`, {
          headers: { Authorization: `Bearer ${connection.accessToken}` },
        })
        if (res.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
        if (!res.ok) throw new Error(`GOOGLE_API_ERROR:${res.status}`)
        return res.json() as Promise<GoogleCalendarListResponse>
      })

      for (const calendar of data.items ?? []) calendarIds.add(calendar.id)
      pageToken = data.nextPageToken
    } while (pageToken)

    return calendarIds
  }

  private availabilityInstant(value: GoogleEventDateTime, calendarTimeZone: string | undefined): string | null {
    if (value.dateTime) {
      return normalizeGoogleDateTime(value.dateTime, value.timeZone ?? calendarTimeZone)
    }
    if (value.date) {
      return normalizeGoogleDateTime(`${value.date}T00:00:00`, value.timeZone ?? calendarTimeZone)
    }
    return null
  }
}

/** Live provider availability query. No event titles or metadata leave this boundary. */
export async function queryGoogleFreeBusy(
  connection: GoogleConnection,
  calendarIds: string[],
  window: AvailabilityWindow,
): Promise<ProviderBusyWindow[]> {
  return new GoogleAvailabilityClient().query(connection, calendarIds, window)
}

export async function queryGoogleAvailability(
  connection: GoogleConnection,
  calendarIds: string[],
  window: AvailabilityWindow,
): Promise<GoogleAvailabilityResult> {
  return new GoogleAvailabilityClient().queryDetailed(connection, calendarIds, window)
}

async function googleFetchOnce<T>(url: string, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  })

  if (res.status === 401) {
    throw new Error('GOOGLE_AUTH_EXPIRED')
  }

  if (!res.ok) {
    throw new Error(`GOOGLE_API_ERROR:${res.status}`)
  }

  return res.json() as Promise<T>
}

async function googleFetch<T>(url: string, accessToken: string): Promise<T> {
  return retryWithBackoff(() => googleFetchOnce<T>(url, accessToken))
}

function hasUtcOffset(value: string): boolean {
  return /[zZ]$/.test(value) || /[+-]\d{2}:\d{2}$/.test(value)
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })

  const parts = formatter.formatToParts(date)
  const map = new Map(parts.map((part) => [part.type, part.value]))
  const asUtc = Date.UTC(
    Number(map.get('year')),
    Number(map.get('month')) - 1,
    Number(map.get('day')),
    Number(map.get('hour')),
    Number(map.get('minute')),
    Number(map.get('second')),
  )

  return asUtc - date.getTime()
}

function normalizeGoogleDateTime(dateTime: string, timeZone: string | undefined): string {
  if (hasUtcOffset(dateTime)) return dateTime

  const normalizedTimeZone = normalizeTimezone(timeZone)
  if (normalizedTimeZone === 'UTC') return `${dateTime}Z`

  const [datePart, rawTimePart = '00:00:00'] = dateTime.split('T')
  const [year, month, day] = datePart.split('-').map(Number)
  const [hourPart, minutePart = '0', secondPart = '0'] = rawTimePart.split(':')
  const [secondWhole, fractional = '0'] = secondPart.split('.')
  const hour = Number(hourPart)
  const minute = Number(minutePart)
  const second = Number(secondWhole)
  const millisecond = Number((fractional + '000').slice(0, 3))

  const wallClockUtc = Date.UTC(year, month - 1, day, hour, minute, second, millisecond)
  let resolved = wallClockUtc

  for (let i = 0; i < 2; i += 1) {
    const offsetMs = getTimeZoneOffsetMs(new Date(resolved), normalizedTimeZone)
    resolved = wallClockUtc - offsetMs
  }

  return new Date(resolved).toISOString()
}

function buildGoogleEventBody(payload: GoogleEventWritePayload): Record<string, unknown> {
  const body: Record<string, unknown> = {
    summary: payload.title,
  }

  if (payload.description != null) {
    body.description = payload.description
  }
  if (payload.location != null) {
    body.location = payload.location
  }
  if (payload.colorId) {
    body.colorId = payload.colorId
  }
  if (payload.reminderMinutes) {
    body.reminders = payload.reminderMinutes.length > 0
      ? { useDefault: false, overrides: payload.reminderMinutes.map((minutes) => ({ method: 'popup', minutes })) }
      : { useDefault: false, overrides: [] }
  }
  if (payload.recurrenceRule) {
    body.recurrence = [payload.recurrenceRule.startsWith('RRULE:') ? payload.recurrenceRule : `RRULE:${payload.recurrenceRule}`]
  }
  const attendees = payload.attendees?.filter(Boolean) ?? []
  if (attendees.length > 0) {
    body.attendees = attendees.map((email) => ({ email }))
  }

  if (payload.allDay) {
    body.start = { date: googleCalendarDate(payload.startTime, payload.timezone ?? 'UTC') }
    body.end = { date: googleCalendarDate(payload.endTime, payload.timezone ?? 'UTC') }
  } else {
    body.start = {
      dateTime: payload.startTime,
      timeZone: payload.timezone ?? 'UTC',
    }
    body.end = {
      dateTime: payload.endTime,
      timeZone: payload.timezone ?? 'UTC',
    }
  }

  return body
}

/** Return the local calendar date represented by an instant in an IANA zone. */
export function googleCalendarDate(value: string, timezone: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) throw new Error('Invalid Google event date')
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value
  const year = part('year')
  const month = part('month')
  const day = part('day')
  if (!year || !month || !day) throw new Error('Could not format Google event date')
  return `${year}-${month}-${day}`
}

/**
 * Google accepts a caller-supplied event ID made from base32hex characters.
 * A deterministic ID makes a repeated provider POST converge on one event.
 */
export async function googleEventIdForIdempotencyKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `sc${hex}`
}

export async function getGoogleConnection(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<GoogleConnection | null> {
  const { data, error } = await calendarIntegrations(supabase)
    .select('id, user_id, access_token, refresh_token, token_expires_at, sync_cursor')
    .eq('user_id', userId)
    .eq('provider', 'google')
    .in('status', ['active', 'expired'])
    .maybeSingle()

  if (error || !data || !data.user_id || (!data.access_token && !data.refresh_token)) {
    return null
  }

  return {
    id: data.id,
    userId: data.user_id,
    accessToken: data.access_token ?? '',
    refreshToken: data.refresh_token ?? null,
    tokenExpiresAt: data.token_expires_at ?? null,
    syncCursor: data.sync_cursor ?? null,
  }
}

export async function refreshGoogleToken(
  supabase: SupabaseClient<Database>,
  connection: GoogleConnection
): Promise<GoogleConnection> {
  if (!connection.refreshToken) {
    await calendarIntegrations(supabase)
      .update({ status: 'expired', last_sync_error: 'missing_refresh_token' })
      .eq('id', connection.id)
      .eq('access_token', connection.accessToken)
    throw new Error('GOOGLE_AUTH_EXPIRED')
  }

  const body = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? '',
    client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
    refresh_token: connection.refreshToken,
    grant_type: 'refresh_token',
  })

  const res = await retryWithBackoff(async () => {
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    })
    if (response.status === 429 || response.status >= 500) {
      throw new Error(`GOOGLE_API_ERROR:${response.status}`)
    }
    return response
  }, 3, 250)

  if (!res.ok) {
    const failure = await res.json().catch(() => ({})) as { error?: string }
    if (rejectedGrant(failure.error)) {
      const update = calendarIntegrations(supabase)
        .update({ status: 'expired', last_sync_error: failure.error })
        .eq('id', connection.id)
      const { error } = await (connection.accessToken
        ? update.eq('access_token', connection.accessToken)
        : update.is('access_token', null))
      if (error) throw error
      throw new Error('GOOGLE_AUTH_EXPIRED')
    }
    // Configuration and temporary provider errors cannot be fixed by signing in.
    throw new Error(`GOOGLE_TOKEN_REFRESH_FAILED:${res.status}`)
  }

  const data = (await res.json()) as { access_token: string; expires_in?: number; refresh_token?: string }
  if (!data.access_token) throw new Error('GOOGLE_TOKEN_REFRESH_INVALID_RESPONSE')
  const expiresAt = data.expires_in
    ? new Date(Date.now() + data.expires_in * 1000).toISOString()
    : null

  const refreshedRow = {
    last_sync_error: null,
    access_token: data.access_token,
    ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
    token_expires_at: expiresAt,
    status: 'active' as const,
  }

  // Optimistic locking first, then a direct fallback update if another request
  // changed the token between read and refresh. That avoids silently dropping a
  // successful provider refresh when the lock misses.
  const lockedUpdate = await calendarIntegrations(supabase)
    .update(refreshedRow)
    .eq('id', connection.id)
    .eq('access_token', connection.accessToken)
    .select('id')
    .maybeSingle()

  if (lockedUpdate.error || !lockedUpdate.data) {
    if (lockedUpdate.error) {
      console.warn('[google.refresh] locked token persist failed; retrying unconditionally', {
        connectionId: connection.id,
        error: lockedUpdate.error.message,
      })
    }

    const fallbackUpdate = await calendarIntegrations(supabase)
      .update(refreshedRow)
      .eq('id', connection.id)
      .select('id')
      .maybeSingle()

    if (fallbackUpdate.error) {
      console.error('[google.refresh] token persist failed', {
        connectionId: connection.id,
        error: fallbackUpdate.error.message,
      })
    }
  }

  return {
    ...connection,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || connection.refreshToken,
    tokenExpiresAt: expiresAt,
  }
}

export async function ensureFreshToken(
  supabase: SupabaseClient<Database>,
  connection: GoogleConnection
): Promise<GoogleConnection> {
  if (
    !connection.accessToken ||
    !Number.isFinite(Date.parse(connection.tokenExpiresAt ?? '')) ||
    Date.now() > Date.parse(connection.tokenExpiresAt ?? '') - 5 * 60 * 1000
  ) {
    return refreshGoogleToken(supabase, connection)
  }

  return connection
}

export async function listCalendars(
  connection: GoogleConnection
): Promise<ExternalCalendarRecord[]> {
  const calendars: ExternalCalendarRecord[] = []
  let pageToken: string | undefined
  let pageCount = 0

  while (pageCount < MAX_CALENDAR_LIST_PAGES) {
    const params = new URLSearchParams({
      minAccessRole: 'reader',
      showHidden: 'false',
    })
    if (pageToken) {
      params.set('pageToken', pageToken)
    }

    const url = `${GOOGLE_API_BASE}/users/me/calendarList?${params.toString()}`
    const data = await googleFetch<GoogleCalendarListResponse>(url, connection.accessToken)

    data.items?.forEach((calendar) => {
      const timestamp = new Date().toISOString()
      calendars.push({
        id: crypto.randomUUID(),
        userId: connection.userId,
        connectionId: connection.id,
        externalId: calendar.id,
        contextCode: calendar.id,
        name: calendar.summary,
        color: calendar.backgroundColor ?? null,
        isPrimary: calendar.primary === true,
        isReadOnly:
          calendar.accessRole === 'reader' || calendar.accessRole === 'freeBusyReader',
        createdAt: timestamp,
        updatedAt: timestamp,
      })
    })

    if (!data.nextPageToken) break
    pageToken = data.nextPageToken
    pageCount += 1
  }

  return calendars
}

type FetchCalendarEventsResult = {
  events: NormalizedEvent[]
  cancelled: string[]
  newSyncToken?: string
  usedFullSync: boolean
}

async function fetchCalendarEvents(
  connection: GoogleConnection,
  calendarId: string,
  window: { start: Date; end: Date },
  syncToken: string | undefined,
  allPages = false,
): Promise<FetchCalendarEventsResult> {
  const events: NormalizedEvent[] = []
  const cancelled: string[] = []
  let newSyncToken: string | undefined
  let pagesFetched = 0
  let usedFullSync = !syncToken

  async function fetchPage(
    isDelta: boolean,
    currentSyncToken: string | undefined,
    pageToken?: string
  ): Promise<void> {
    if (!allPages && pagesFetched >= MAX_EVENT_PAGES) return
    pagesFetched += 1

    const params = new URLSearchParams({ singleEvents: 'true' })
    if (isDelta && currentSyncToken) {
      if (!pageToken) {
        params.set('syncToken', currentSyncToken)
      }
    } else {
      params.set('timeMin', window.start.toISOString())
      params.set('timeMax', window.end.toISOString())
      params.set('orderBy', 'startTime')
      params.set('maxResults', '250')
    }

    if (pageToken) {
      params.set('pageToken', pageToken)
    }

    const encodedCalId = encodeURIComponent(calendarId)
    const url = `${GOOGLE_API_BASE}/calendars/${encodedCalId}/events?${params.toString()}`

    let data: GoogleEventsResponse
    try {
      data = await googleFetch<GoogleEventsResponse>(url, connection.accessToken)
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error('Unknown Google fetch error')
      if (err.message === 'GOOGLE_API_ERROR:410' && isDelta) {
        usedFullSync = true
        await fetchPage(false, undefined, undefined)
        return
      }
      throw err
    }

    for (const item of data.items ?? []) {
      if (item.status === 'cancelled') {
        cancelled.push(item.id)
        continue
      }
      if (!item.start || !item.end) continue

      // All-day events (start.date, no dateTime) are anchored at NOON UTC — not
      // midnight — so the calendar day is stable across timezones. Midnight UTC
      // renders as the previous day west of UTC (e.g. a July 4 holiday shows
      // July 3 in US Eastern), which is the "a day early" bug.
      const startTime =
        item.start.dateTime
          ? normalizeGoogleDateTime(item.start.dateTime, item.start.timeZone)
          : (item.start.date ? `${item.start.date}T12:00:00Z` : undefined)
      const endTime =
        item.end.dateTime
          ? normalizeGoogleDateTime(item.end.dateTime, item.end.timeZone ?? item.start.timeZone)
          : (item.end.date ? `${item.end.date}T12:00:00Z` : undefined)
      if (!startTime || !endTime) continue

      const entryPoints = (item.conferenceData as Record<string, unknown> | undefined)?.entryPoints as
        | Array<Record<string, unknown>>
        | undefined
      const videoEntry = entryPoints?.find(
        (entry) => entry.entryPointType === 'video'
      )

      const startTimezone = normalizeTimezone(item.start.timeZone)
      const nowIso = new Date().toISOString()

      const sourceMetadata: Record<string, unknown> = {
        attendees: providerAttendees(item.attendees),
        googleCalendarId: calendarId,
        htmlLink: item.htmlLink ?? null,
        recurringEventId: item.recurringEventId ?? null,
        organizer: item.organizer?.email ?? null,
        attendeeCount: item.attendees?.length ?? 0,
        conferenceLink: videoEntry?.uri ?? null,
        meetingCode: (item.conferenceData as Record<string, unknown>)?.conferenceId ?? null,
      }

      const normalized: NormalizedEvent = {
        provider: 'google',
        externalCalendarId: calendarId,
        externalEventId: item.id,
        sourceType: 'event',
        title: item.summary ?? '(No title)',
        description: item.description ?? null,
        location: item.location ?? null,
        startTime,
        endTime,
        allDay: Boolean(item.start.date && !item.start.dateTime),
        timezone: startTimezone,
        status: item.status ?? 'confirmed',
        sourceMetadata,
        contentHash: buildContentHash({
          title: item.summary ?? '(No title)',
          startTime,
          endTime,
          status: item.status ?? 'confirmed',
          sourceMetadata,
        }),
        lastSeenAt: nowIso,
        isStale: false,
        userId: connection.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      }

      events.push(normalized)
    }

    if (data.nextSyncToken) {
      newSyncToken = data.nextSyncToken
    }

    if (data.nextPageToken) {
      await fetchPage(isDelta, currentSyncToken, data.nextPageToken)
    }
  }

  await fetchPage(!!syncToken, syncToken, undefined)

  return { events, cancelled, newSyncToken, usedFullSync }
}

export async function listEvents(
  connection: GoogleConnection,
  calendarIds: string[],
  window: { start: Date; end: Date },
  syncCursors: Record<string, string>,
  allPages = false,
): Promise<ListEventsResult> {
  const allEvents: NormalizedEvent[] = []
  const updatedSyncCursors: Record<string, string> = { ...syncCursors }
  const cancelledByCalendar: Record<string, string[]> = {}

  for (let i = 0; i < calendarIds.length; i += MAX_CONCURRENT_CALENDARS) {
    const batch = calendarIds.slice(i, i + MAX_CONCURRENT_CALENDARS)
    const promises = batch.map((calendarId) =>
      fetchCalendarEvents(connection, calendarId, window, syncCursors[calendarId], allPages)
    )

    const results = await Promise.all(promises)

    for (let j = 0; j < batch.length; j += 1) {
      const calendarId = batch[j]
      const calendarResult = results[j]
      allEvents.push(...calendarResult.events)

      if (calendarResult.cancelled.length > 0) {
        cancelledByCalendar[calendarId] = calendarResult.cancelled
      }

      if (calendarResult.newSyncToken) {
        updatedSyncCursors[calendarId] = calendarResult.newSyncToken
      } else if (calendarResult.usedFullSync) {
        // If Google forced a fallback full sync (typically due to 410),
        // drop the stale incremental cursor unless we received a replacement.
        delete updatedSyncCursors[calendarId]
      }
    }
  }

  return { events: allEvents, syncCursors: updatedSyncCursors, cancelledByCalendar }
}

export async function createMeetLink(
  connection: GoogleConnection,
  calendarId: string,
  eventBody: Record<string, unknown>,
  stableRequestId?: string,
): Promise<{ eventBodyWithMeet: Record<string, unknown>; conferenceRequestId: string }> {
  const requestId = stableRequestId ?? crypto.randomUUID()
  return {
    eventBodyWithMeet: {
      ...eventBody,
      conferenceData: {
        createRequest: {
          requestId,
          conferenceSolutionKey: { type: 'hangoutsMeet' },
        },
      },
    },
    conferenceRequestId: requestId,
  }
}

export function extractMeetLink(
  googleEventResponse: Record<string, unknown>
): ConferencingResult {
  const conferenceData = googleEventResponse.conferenceData as Record<string, unknown> | undefined
  if (!conferenceData) {
    return {
      type: 'none',
      conferenceLink: null,
      conferenceId: null,
      conferenceHostLink: null,
      conferenceMetadata: {},
      status: 'failed',
      error: 'No conferenceData in response',
    }
  }

  const status = (conferenceData.createRequest as any)?.status?.statusCode as string | undefined
  const entryPoints = conferenceData.entryPoints as Array<Record<string, unknown>> | undefined
  const videoEntry = entryPoints?.find((ep) => ep.entryPointType === 'video')

  return {
    type: 'meet',
    conferenceLink: (videoEntry?.uri as string) ?? null,
    conferenceId: (conferenceData.conferenceId as string) ?? null,
    conferenceHostLink: null,
    conferenceMetadata: {
      meetingCode: conferenceData.conferenceId ?? null,
      phoneEntryPoints: entryPoints?.filter((ep) => ep.entryPointType === 'phone') ?? [],
      requestId: (conferenceData.createRequest as any)?.requestId ?? null,
    },
    status: status === 'success' ? 'success' : status === 'pending' ? 'pending' : 'failed',
    error: status === 'failure' ? 'Google Meet creation failed' : null,
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function pollMeetStatus(
  connection: GoogleConnection,
  calendarId: string,
  googleEventId: string,
  maxAttempts: number = 3,
  delayMs: number = 1000
): Promise<ConferencingResult> {
  let lastResult: ConferencingResult | null = null

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = await fetch(`${GOOGLE_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(googleEventId)}?conferenceDataVersion=1`, {
      headers: {
        Authorization: `Bearer ${connection.accessToken}`,
      },
    })

    if (result.status === 401) {
      throw new Error('GOOGLE_AUTH_EXPIRED')
    }

    if (!result.ok) {
      const body = await result.text().catch(() => '')
      throw new Error(`GOOGLE_API_ERROR:${result.status} ${body}`)
    }

    const payload = (await result.json()) as Record<string, unknown>
    const conferencing = extractMeetLink(payload)
    lastResult = conferencing

    if (conferencing.status !== 'pending') {
      return conferencing
    }

    if (attempt < maxAttempts) {
      await sleep(delayMs)
    }
  }

  return lastResult ?? {
    type: 'meet',
    conferenceLink: null,
    conferenceId: null,
    conferenceHostLink: null,
    conferenceMetadata: {},
    status: 'pending',
    error: null,
  }
}

export async function writeEventToGoogle(
  connection: GoogleConnection,
  calendarId: string,
  payload: GoogleEventWritePayload
): Promise<GoogleEventWriteResult> {
  const encodedCalId = encodeURIComponent(calendarId)
  const baseUrl = `${GOOGLE_API_BASE}/calendars/${encodedCalId}/events`
  let url = baseUrl
  let body = buildGoogleEventBody(payload)
  const providerEventId = payload.idempotencyKey
    ? await googleEventIdForIdempotencyKey(payload.idempotencyKey)
    : null
  if (providerEventId) body = { ...body, id: providerEventId }

  if (payload.addMeet) {
    const { eventBodyWithMeet } = await createMeetLink(connection, calendarId, body, providerEventId ?? undefined)
    body = eventBodyWithMeet
    url = `${baseUrl}?conferenceDataVersion=1`
  }

  if ((payload.attendees?.length ?? 0) > 0) {
    url += `${url.includes('?') ? '&' : '?'}sendUpdates=all`
  }

  let res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })

  if (res.status === 409 && providerEventId) {
    // A prior identical command already created this event. Read the existing
    // provider acknowledgement instead of treating the safe replay as failure.
    res = await fetch(`${baseUrl}/${encodeURIComponent(providerEventId)}?conferenceDataVersion=1`, {
      headers: { Authorization: `Bearer ${connection.accessToken}` },
    })
  }
  if (res.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
  if (res.status === 403) throw new Error('GOOGLE_WRITE_FORBIDDEN')
  if (!res.ok) throw new Error(`GOOGLE_API_ERROR:${res.status}`)

  const data = (await res.json()) as { id: string; htmlLink: string }
  const conferencing = payload.addMeet
    ? extractMeetLink(data)
    : {
        type: 'none' as const,
        conferenceLink: null,
        conferenceId: null,
        conferenceHostLink: null,
        conferenceMetadata: {},
        status: 'success' as const,
        error: null,
      }

  return {
    googleEventId: data.id,
    htmlLink: data.htmlLink,
    calendarId,
    conferencing,
  }
}

export async function updateEventOnGoogle(
  connection: GoogleConnection,
  calendarId: string,
  googleEventId: string,
  payload: GoogleEventWritePayload
): Promise<GoogleEventWriteResult> {
  const encodedCalId = encodeURIComponent(calendarId)
  const encodedEventId = encodeURIComponent(googleEventId)
  const sendUpdates = (payload.attendees?.length ?? 0) > 0 ? '&sendUpdates=all' : ''
  const url = `${GOOGLE_API_BASE}/calendars/${encodedCalId}/events/${encodedEventId}?conferenceDataVersion=1${sendUpdates}`
  let body = buildGoogleEventBody(payload)

  if (payload.addMeet) {
    const requestId = await googleEventIdForIdempotencyKey(
      payload.idempotencyKey ?? `google-meet:${calendarId}:${googleEventId}`,
    )
    const { eventBodyWithMeet } = await createMeetLink(connection, calendarId, body, requestId)
    body = eventBodyWithMeet
  }

  const res = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })

  if (res.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
  if (res.status === 404) throw new Error('GOOGLE_EVENT_NOT_FOUND')
  if (!res.ok) throw new Error(`GOOGLE_API_ERROR:${res.status}`)

  const data = (await res.json()) as Record<string, unknown> & { id: string; htmlLink: string }
  let conferencing: ConferencingResult = payload.addMeet
    ? extractMeetLink(data)
    : {
        type: 'none',
        conferenceLink: null,
        conferenceId: null,
        conferenceHostLink: null,
        conferenceMetadata: {},
        status: 'success',
        error: null,
      }

  if (payload.addMeet && conferencing.status === 'pending') {
    conferencing = await pollMeetStatus(connection, calendarId, data.id || googleEventId)
  }

  return {
    googleEventId: data.id,
    htmlLink: data.htmlLink,
    calendarId,
    conferencing,
  }
}

export async function deleteEventFromGoogle(
  connection: GoogleConnection,
  calendarId: string,
  googleEventId: string
): Promise<void> {
  const encodedCalId = encodeURIComponent(calendarId)
  const encodedEventId = encodeURIComponent(googleEventId)
  const url = `${GOOGLE_API_BASE}/calendars/${encodedCalId}/events/${encodedEventId}`

  const res = await fetch(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
    },
  })

  if (res.status === 404) return
  if (res.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
  if (!res.ok) throw new Error(`GOOGLE_API_ERROR:${res.status}`)
}

// ── Gmail send ─────────────────────────────────────────────────────────────

export type MailAttachment = {
  filename: string
  mimeType: string
  contentBase64: string // standard base64 of the raw file bytes
}

export type GmailSendPayload = {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  body: string
  bodyHtml?: string
  replyTo?: string
  from?: string // Display name or "Name <email>" for From header
  /** Additional RFC 5322 headers, for provider-supported delivery controls such as List-Unsubscribe. */
  headers?: Record<string, string>
  attachments?: MailAttachment[]
}

export type GmailSendResult = {
  messageId: string
  threadId: string
}

export type GmailDraftResult = {
  draftId: string
  messageId?: string
  threadId?: string
}

export function base64urlEncode(input: string): string {
  const encoder = new TextEncoder()
  const bytes = encoder.encode(input)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** RFC 5322 encoded-word for non-ASCII subjects */
function encodeSubject(subject: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7E]*$/.test(subject)) return subject
  const encoded = Buffer.from(subject, 'utf-8').toString('base64')
  return `=?UTF-8?B?${encoded}?=`
}

export function buildMimeMessage(payload: GmailSendPayload): string {
  const boundary = `----=_Part_${Date.now()}_${Math.random().toString(36).slice(2)}`
  const messageId = `<${Date.now()}.${Math.random().toString(36).slice(2)}@scholarcal.com>`
  const lines: string[] = []

  lines.push(`Message-ID: ${messageId}`)
  lines.push(`Date: ${new Date().toUTCString()}`)
  if (payload.from) {
    lines.push(`From: ${payload.from}`)
  }
  lines.push(`To: ${payload.to.join(', ')}`)
  if (payload.cc && payload.cc.length > 0) {
    lines.push(`Cc: ${payload.cc.join(', ')}`)
  }
  if (payload.bcc && payload.bcc.length > 0) {
    lines.push(`Bcc: ${payload.bcc.join(', ')}`)
  }
  if (payload.replyTo) {
    lines.push(`Reply-To: ${payload.replyTo}`)
  }
  if (payload.headers) {
    for (const [name, value] of Object.entries(payload.headers)) {
      // Header names and values must be single-line to prevent MIME header injection.
      if (!/^[A-Za-z0-9-]+$/.test(name) || /[\r\n]/.test(value)) {
        throw new Error('Invalid Gmail message header')
      }
      lines.push(`${name}: ${value}`)
    }
  }
  lines.push(`Subject: ${encodeSubject(payload.subject)}`)
  lines.push('MIME-Version: 1.0')
  lines.push('X-Mailer: ScholarCal/1.0')

  const attachments = payload.attachments ?? []
  if (attachments.length > 0) {
    // multipart/mixed: the message body (a nested part) followed by each
    // base64-encoded file attachment.
    const mixedBoundary = `----=_Mixed_${Date.now()}_${Math.random().toString(36).slice(2)}`
    lines.push(`Content-Type: multipart/mixed; boundary="${mixedBoundary}"`)
    lines.push('')
    lines.push(`--${mixedBoundary}`)
    // Body part
    if (payload.bodyHtml) {
      lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`)
      lines.push('')
      lines.push(`--${boundary}`)
      lines.push('Content-Type: text/plain; charset="UTF-8"')
      lines.push('Content-Transfer-Encoding: 8bit')
      lines.push('')
      lines.push(payload.body)
      lines.push(`--${boundary}`)
      lines.push('Content-Type: text/html; charset="UTF-8"')
      lines.push('Content-Transfer-Encoding: 8bit')
      lines.push('')
      lines.push(payload.bodyHtml)
      lines.push(`--${boundary}--`)
    } else {
      lines.push('Content-Type: text/plain; charset="UTF-8"')
      lines.push('Content-Transfer-Encoding: 8bit')
      lines.push('')
      lines.push(payload.body)
    }
    // Attachment parts
    for (const att of attachments) {
      lines.push(`--${mixedBoundary}`)
      lines.push(`Content-Type: ${att.mimeType}; name="${att.filename}"`)
      lines.push('Content-Transfer-Encoding: base64')
      lines.push(`Content-Disposition: attachment; filename="${att.filename}"`)
      lines.push('')
      // Wrap base64 at 76 chars per RFC 2045
      lines.push(att.contentBase64.replace(/.{76}/g, '$&\r\n'))
    }
    lines.push(`--${mixedBoundary}--`)
    return lines.join('\r\n')
  }

  if (payload.bodyHtml) {
    lines.push(`Content-Type: multipart/alternative; boundary="${boundary}"`)
    lines.push('')
    lines.push(`--${boundary}`)
    lines.push('Content-Type: text/plain; charset="UTF-8"')
    lines.push('Content-Transfer-Encoding: 8bit')
    lines.push('')
    lines.push(payload.body)
    lines.push(`--${boundary}`)
    lines.push('Content-Type: text/html; charset="UTF-8"')
    lines.push('Content-Transfer-Encoding: 8bit')
    lines.push('')
    lines.push(payload.bodyHtml)
    lines.push(`--${boundary}--`)
  } else {
    lines.push('Content-Type: text/plain; charset="UTF-8"')
    lines.push('Content-Transfer-Encoding: 8bit')
    lines.push('')
    lines.push(payload.body)
  }

  return lines.join('\r\n')
}

/** Extract error detail from Gmail API JSON response */
async function extractGmailError(res: Response): Promise<string> {
  try {
    const body = await res.json()
    const detail = body?.error?.message ?? body?.error?.errors?.[0]?.message
    if (detail) return String(detail)
  } catch {
    // body wasn't JSON
  }
  return `HTTP ${res.status}`
}

/**
 * Send an email via Gmail API with retry on transient failures.
 * Throws typed errors:
 *   - GOOGLE_AUTH_EXPIRED (401) — caller should refresh token and retry
 *   - GOOGLE_MAIL_SCOPE_MISSING (403) — user needs to grant gmail.send scope
 *   - GOOGLE_MAIL_ERROR:<status>:<detail> (4xx/5xx) — includes server error message
 */
export async function sendGmail(
  connection: GoogleConnection,
  payload: GmailSendPayload
): Promise<GmailSendResult> {
  return retryWithBackoff(() => sendGmailOnce(connection, payload), 3, 1000)
}

/**
 * One provider attempt. Campaign delivery uses this variant because retrying a
 * timed-out send can duplicate a message that Gmail already accepted.
 */
export async function sendGmailOnce(
  connection: GoogleConnection,
  payload: GmailSendPayload
): Promise<GmailSendResult> {
  const mime = buildMimeMessage(payload)
  const raw = base64urlEncode(mime)
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  })

  if (res.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
  if (res.status === 403) throw new Error('GOOGLE_MAIL_SCOPE_MISSING')
  if (!res.ok) {
    const detail = await extractGmailError(res)
    throw new Error(`GOOGLE_MAIL_ERROR:${res.status}:${detail}`)
  }

  const data = (await res.json()) as { id: string; threadId: string }
  return { messageId: data.id, threadId: data.threadId }
}

export async function createGmailDraft(
  connection: GoogleConnection,
  payload: GmailSendPayload
): Promise<GmailDraftResult> {
  const mime = buildMimeMessage(payload)
  const raw = base64urlEncode(mime)

  return retryWithBackoff(async () => {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${connection.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: { raw } }),
    })

    if (res.status === 401) throw new Error('GOOGLE_AUTH_EXPIRED')
    if (res.status === 403) throw new Error('GOOGLE_MAIL_SCOPE_MISSING')
    if (!res.ok) {
      const detail = await extractGmailError(res)
      throw new Error(`GOOGLE_MAIL_ERROR:${res.status}:${detail}`)
    }

    const data = (await res.json()) as {
      id: string
      message?: { id?: string; threadId?: string }
    }
    return {
      draftId: data.id,
      messageId: data.message?.id,
      threadId: data.message?.threadId,
    }
  }, 3, 1000)
}

export async function markCancelledEvents(
  supabase: SupabaseClient<Database>,
  userId: string,
  calendarId: string,
  cancelledEventIds: string[]
): Promise<number> {
  if (cancelledEventIds.length === 0) return 0

  const { data, error } = await supabase
    .from('external_events')
    .update({ is_stale: true, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('provider', 'google')
    .eq('external_calendar_id', calendarId)
    .in('external_event_id', cancelledEventIds)
    .select('id')

  if (error) {
    throw error
  }

  return data?.length ?? 0
}
