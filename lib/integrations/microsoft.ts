import { calendarIntegrations } from '@/lib/integrations/calendarIntegrationTable'
import { rejectedGrant } from './calendarHealth'
import { providerAttendees } from '@/lib/calendar/participants'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import {
  buildContentHash,
  type ConferencingResult,
  type ExternalCalendarRecord,
  type MicrosoftConnection,
  type NormalizedEvent,
} from '@/lib/integrations/types'
import { normalizeTimezone, stripHtmlTags } from '@/lib/utils/timezone'
import {
  buildMicrosoftGraphRecurrence,
  microsoftCalendarDate,
} from '@/lib/integrations/microsoftRecurrence'

export type { MicrosoftConnection } from '@/lib/integrations/types'

const GRAPH = 'https://graph.microsoft.com/v1.0'
const MAX_CALENDAR_PAGES = 10
const MAX_EVENT_PAGES = 20
const MAX_CONCURRENT_CALENDARS = 10

// ── Graph API helper ─────────────────────────────────────────────────────────

function graphHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
    ConsistencyLevel: 'eventual',
    // Return all datetimes in UTC so we can store them directly in TIMESTAMPTZ columns
    // calendarView/delta rejects $top; Graph requires page-size hints via Prefer.
    Prefer: 'outlook.timezone="UTC", odata.maxpagesize=50',
  }
}

async function graphFetch(
  accessToken: string,
  path: string,
  options?: RequestInit
): Promise<Response> {
  const url = path.startsWith('https://') ? path : `${GRAPH}${path}`
  const res = await fetch(url, {
    ...options,
    headers: {
      ...graphHeaders(accessToken),
      ...(options?.headers ?? {}),
    },
  })
  if (res.status === 401) throw new Error('MICROSOFT_AUTH_EXPIRED')
  if (res.status === 403) throw new Error('MICROSOFT_PERMISSION_DENIED')
  return res
}

/**
 * Retries a transient Graph failure (429 rate-limit, 5xx) with backoff,
 * honoring Retry-After when the API sends one. Unlike Google's integration
 * (which already retries via retryWithBackoff), Microsoft calendarView reads
 * had no retry at all — a single throttled response failed the whole
 * availability check with no recovery, which surfaced as a live confirm-time
 * 503 immediately after a prior Graph call for the same request. 401/403
 * still throw immediately from graphFetch and are never retried here.
 */
async function graphFetchWithRetry(
  accessToken: string,
  url: string,
  maxAttempts = 3,
  baseDelayMs = 1000,
): Promise<Response> {
  let res: Response
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    res = await graphFetch(accessToken, url)
    const transient = res.status === 429 || (res.status >= 500 && res.status <= 599)
    if (!transient || attempt >= maxAttempts) return res
    const retryAfterSeconds = Number(res.headers.get('Retry-After'))
    const delayMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? retryAfterSeconds * 1000
      : baseDelayMs * 2 ** (attempt - 1)
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  }
  return res!
}

// ── Token management ─────────────────────────────────────────────────────────

export async function getMicrosoftConnection(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<MicrosoftConnection | null> {
  const { data, error } = await calendarIntegrations(supabase)
    .select('id, user_id, access_token, refresh_token, token_expires_at, sync_cursor')
    .eq('user_id', userId)
    .eq('provider', 'microsoft')
    .in('status', ['active', 'expired'])
    .maybeSingle()

  if (error || !data || !data.user_id || !data.access_token) return null

  return {
    id: data.id,
    userId: data.user_id,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    tokenExpiresAt: data.token_expires_at ?? null,
    syncCursor: data.sync_cursor ?? null,
    tenantId: null,
  }
}

export async function refreshMicrosoftToken(
  supabase: SupabaseClient<Database>,
  connection: MicrosoftConnection
): Promise<MicrosoftConnection> {
  if (!connection.refreshToken) {
    await calendarIntegrations(supabase)
      .update({ status: 'expired', last_sync_error: 'missing_refresh_token' })
      .eq('id', connection.id)
      .eq('access_token', connection.accessToken)
    throw new Error('MICROSOFT_AUTH_EXPIRED')
  }

  // Omitting scope renews the existing grant, including personal Outlook permissions.
  const res = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID ?? '',
      client_secret: process.env.MICROSOFT_CLIENT_SECRET ?? '',
      refresh_token: connection.refreshToken,
      grant_type: 'refresh_token',
    }),
  })

  if (!res.ok) {
    const failure = await res.json().catch(() => null)
    if (!rejectedGrant(failure?.error)) throw new Error(`MICROSOFT_TOKEN_REFRESH_FAILED:${res.status}`)
    const { error } = await calendarIntegrations(supabase)
      .update({ status: 'expired', last_sync_error: failure.error })
      .eq('id', connection.id)
      .eq('access_token', connection.accessToken)
    if (error) throw error
    throw new Error('MICROSOFT_AUTH_EXPIRED')
  }

  const data = (await res.json()) as { access_token: string; expires_in?: number; refresh_token?: string }
  if (!data.access_token) throw new Error('MICROSOFT_TOKEN_REFRESH_INVALID_RESPONSE')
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

  // A concurrent reconnect or token rotation owns the newer credential.
  const lockedUpdate = await calendarIntegrations(supabase)
    .update(refreshedRow)
    .eq('id', connection.id)
    .eq('access_token', connection.accessToken)
    .select('id')
    .maybeSingle()

  if (lockedUpdate.error) throw lockedUpdate.error
  if (!lockedUpdate.data) throw new Error('MICROSOFT_CREDENTIAL_CHANGED')

  return {
    ...connection,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || connection.refreshToken,
    tokenExpiresAt: expiresAt,
  }
}

export async function ensureFreshToken(
  supabase: SupabaseClient<Database>,
  connection: MicrosoftConnection
): Promise<MicrosoftConnection> {
  if (
    connection.tokenExpiresAt === null || !Number.isFinite(Date.parse(connection.tokenExpiresAt)) ||
    Date.now() > Date.parse(connection.tokenExpiresAt) - 5 * 60 * 1000
  ) {
    return refreshMicrosoftToken(supabase, connection)
  }
  return connection
}

// ── listCalendars ────────────────────────────────────────────────────────────

type GraphCalendar = {
  id: string
  name: string
  hexColor?: string
  isDefaultCalendar?: boolean
  canEdit?: boolean
}

type GraphCalendarListResponse = {
  value?: GraphCalendar[]
  '@odata.nextLink'?: string
}

export async function listCalendars(
  connection: MicrosoftConnection
): Promise<ExternalCalendarRecord[]> {
  const calendars: ExternalCalendarRecord[] = []
  let nextUrl: string | undefined = '/me/calendars?$select=id,name,hexColor,isDefaultCalendar,canEdit'
  let pageCount = 0

  while (nextUrl && pageCount < MAX_CALENDAR_PAGES) {
    const res = await graphFetch(connection.accessToken, nextUrl)
    if (!res.ok) {
      let detail = ''
      try {
        const errBody = await res.text()
        detail = errBody.slice(0, 500)
      } catch { /* ignore */ }
      throw new Error(`MICROSOFT_API_ERROR:${res.status}${detail ? ` — ${detail}` : ''}`)
    }

    const data = (await res.json()) as GraphCalendarListResponse
    const timestamp = new Date().toISOString()

    for (const cal of data.value ?? []) {
      calendars.push({
        id: crypto.randomUUID(),
        userId: connection.userId,
        connectionId: connection.id,
        externalId: cal.id,
        contextCode: cal.id,
        name: cal.name,
        color: cal.hexColor ?? null,
        isPrimary: cal.isDefaultCalendar === true,
        isReadOnly: cal.canEdit === false,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
    }

    nextUrl = data['@odata.nextLink']
    pageCount += 1
  }

  return calendars
}

// ── listEvents (with delta sync) ─────────────────────────────────────────────

type GraphEventDateTime = {
  dateTime?: string
  timeZone?: string
}

type GraphEventBody = {
  contentType?: string
  content?: string
}

type GraphEventLocation = {
  displayName?: string
}

type GraphOnlineMeeting = {
  joinUrl?: string
}

type GraphEvent = {
  id: string
  subject?: string
  bodyPreview?: string
  start?: GraphEventDateTime
  end?: GraphEventDateTime
  body?: GraphEventBody
  location?: GraphEventLocation
  isAllDay?: boolean
  isCancelled?: boolean
  isOnlineMeeting?: boolean
  onlineMeeting?: GraphOnlineMeeting
  attendees?: Array<{ emailAddress?: { address?: string }; status?: { response?: string } }>
  sensitivity?: string
  showAs?: string
  seriesMasterId?: string
  lastModifiedDateTime?: string
}

type GraphEventsResponse = {
  value?: GraphEvent[]
  '@odata.nextLink'?: string
  '@odata.deltaLink'?: string
}

type FetchCalendarEventsResult = {
  events: NormalizedEvent[]
  cancelled: string[]
  newDeltaLink?: string
  usedFullSync: boolean
}

type MicrosoftCalendarTarget = {
  id: string
  isPrimary: boolean
}

function normalizeMicrosoftTitle(item: Pick<GraphEvent, 'subject' | 'bodyPreview' | 'body'>): string {
  const subject = item.subject?.trim()
  if (subject) return subject

  const bodyPreview = item.bodyPreview?.trim()
  if (bodyPreview) return bodyPreview

  const bodyText = item.body?.contentType === 'html'
    ? stripHtmlTags(item.body.content ?? '').trim()
    : (item.body?.content ?? '').trim()
  if (bodyText) {
    const firstLine = bodyText.split('\n').map((line) => line.trim()).find(Boolean)
    if (firstLine) return firstLine
  }

  return '(No title)'
}

function buildCalendarViewListUrl(
  calendar: MicrosoftCalendarTarget,
  window: { start: Date; end: Date }
): string {
  const basePath = calendar.isPrimary
    ? '/me/calendar/calendarView'
    : `/me/calendars/${encodeURIComponent(calendar.id)}/calendarView`

  return `${basePath}?startDateTime=${encodeURIComponent(window.start.toISOString())}`
    + `&endDateTime=${encodeURIComponent(window.end.toISOString())}`
}

function buildCalendarViewDeltaUrl(
  calendar: MicrosoftCalendarTarget,
  window: { start: Date; end: Date }
): string {
  const basePath = calendar.isPrimary
    ? '/me/calendarView/delta'
    : `/me/calendars/${encodeURIComponent(calendar.id)}/calendarView/delta`

  return `${basePath}?startDateTime=${encodeURIComponent(window.start.toISOString())}`
    + `&endDateTime=${encodeURIComponent(window.end.toISOString())}`
}

async function fetchCalendarEvents(
  connection: MicrosoftConnection,
  calendar: MicrosoftCalendarTarget,
  window: { start: Date; end: Date },
  deltaLink: string | undefined,
  allPages = false,
): Promise<FetchCalendarEventsResult> {
  const events: NormalizedEvent[] = []
  const cancelled: string[] = []
  let newDeltaLink: string | undefined
  let pagesFetched = 0
  let usedFullSync = !deltaLink

  async function fetchPage(url: string): Promise<void> {
    if (!allPages && pagesFetched >= MAX_EVENT_PAGES) return
    pagesFetched += 1

    let res: Response
    try {
      res = await graphFetchWithRetry(connection.accessToken, url)
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'MICROSOFT_AUTH_EXPIRED') throw err
      if (err instanceof Error && err.message === 'MICROSOFT_PERMISSION_DENIED') throw err
      throw err
    }

    if ((res.status === 410 || res.status === 400) && !usedFullSync) {
      // Delta token expired (410) or calendar doesn't support delta (400)
      // Fall back to a fresh calendarView delta query for this window.
      usedFullSync = true
      await fetchPage(buildCalendarViewListUrl(calendar, window))
      return
    }

    if (!res.ok) {
      let detail = ''
      try {
        const errBody = await res.text()
        detail = errBody.slice(0, 500)
      } catch { /* ignore */ }
      throw new Error(`MICROSOFT_API_ERROR:${res.status}${detail ? ` — ${detail}` : ''}`)
    }

    const data = (await res.json()) as GraphEventsResponse
    const nowIso = new Date().toISOString()

    for (const item of data.value ?? []) {
      if (item.isCancelled === true) {
        cancelled.push(item.id)
        continue
      }
      if (!item.start?.dateTime || !item.end?.dateTime) continue

      // Microsoft Graph returns dateTime without offset (e.g. "2026-03-07T10:00:00.0000000").
      // With Prefer: outlook.timezone="UTC" header, these are guaranteed UTC.
      // Append Z if no offset present so Postgres TIMESTAMPTZ stores correctly.
      const ensureUtcSuffix = (dt: string) =>
        /[Zz]$/.test(dt) || /[+-]\d{2}:\d{2}$/.test(dt) ? dt : `${dt}Z`
      // All-day events carry a midnight dateTime; anchor them at NOON UTC so the
      // calendar day is stable across timezones (midnight UTC renders as the
      // previous day west of UTC — the "a day early" bug).
      const isAllDay = item.isAllDay === true
      const startTime = isAllDay
        ? `${item.start.dateTime.split('T')[0]}T12:00:00Z`
        : ensureUtcSuffix(item.start.dateTime)
      const endTime = isAllDay
        ? `${item.end.dateTime.split('T')[0]}T12:00:00Z`
        : ensureUtcSuffix(item.end.dateTime)
      const title = normalizeMicrosoftTitle(item)
      const description = item.body?.contentType === 'html'
        ? stripHtmlTags(item.body.content ?? '')
        : item.body?.content ?? null
      const status = item.showAs === 'busy' ? 'confirmed' : item.showAs ?? 'confirmed'

      const sourceMetadata: Record<string, unknown> = {
        attendees: providerAttendees(item.attendees),
        microsoftCalendarId: calendar.id,
        isOnlineMeeting: item.isOnlineMeeting ?? false,
        conferenceLink: item.onlineMeeting?.joinUrl ?? null,
        sensitivity: item.sensitivity ?? 'normal',
        showAs: item.showAs ?? 'busy',
        seriesMasterId: item.seriesMasterId ?? null,
        lastModifiedDateTime: item.lastModifiedDateTime ?? null,
      }

      events.push({
        provider: 'microsoft',
        externalCalendarId: calendar.id,
        externalEventId: item.id,
        sourceType: 'event',
        title,
        description,
        location: item.location?.displayName ?? null,
        startTime,
        endTime,
        allDay: isAllDay,
        timezone: normalizeTimezone(item.start.timeZone),
        status,
        sourceMetadata,
        contentHash: buildContentHash({ title, startTime, endTime, status, sourceMetadata }),
        lastSeenAt: nowIso,
        isStale: false,
        userId: connection.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
    }

    if (data['@odata.deltaLink']) {
      newDeltaLink = data['@odata.deltaLink']
    }

    if (data['@odata.nextLink']) {
      await fetchPage(data['@odata.nextLink'])
    }
  }

  if (deltaLink) {
    // Delta sync — deltaLink is a full URL
    await fetchPage(deltaLink)
  } else {
    // Full sync uses plain calendarView. This is the documented full-window read path
    // and has been more reliable than calendarView/delta for special Outlook calendars.
    await fetchPage(buildCalendarViewListUrl(calendar, window))
  }

  return { events, cancelled, newDeltaLink, usedFullSync }
}

export type ListEventsResult = {
  events: NormalizedEvent[]
  syncCursors: Record<string, string>
  cancelledByCalendar: Record<string, string[]>
  errors: string[]
}

export type MicrosoftBusyWindow = {
  calendarId: string
  start: string
  end: string
}

/** Live calendar-view availability query, reduced to opaque busy windows. */
export async function queryMicrosoftFreeBusy(
  connection: MicrosoftConnection,
  calendars: Array<{ externalId: string; isPrimary: boolean }>,
  window: { start: Date; end: Date },
): Promise<MicrosoftBusyWindow[]> {
  if (calendars.length === 0) return []
  const result = await listEvents(connection, calendars, window, {})
  if (result.errors.length > 0) {
    throw new Error(`MICROSOFT_AVAILABILITY_PARTIAL:${result.errors.join(' | ')}`)
  }
  return result.events.flatMap((event) => {
    const status = (event.status ?? '').toLowerCase()
    if (status === 'free' || status === 'cancelled' || status === 'canceled') return []
    return [{
      calendarId: event.externalCalendarId,
      start: event.startTime,
      end: event.endTime,
    }]
  })
}

export async function listEvents(
  connection: MicrosoftConnection,
  calendars: Array<Pick<ExternalCalendarRecord, 'externalId' | 'isPrimary'>>,
  window: { start: Date; end: Date },
  syncCursors: Record<string, string>,
  allPages = false,
): Promise<ListEventsResult> {
  const allEvents: NormalizedEvent[] = []
  const updatedSyncCursors: Record<string, string> = { ...syncCursors }
  const cancelledByCalendar: Record<string, string[]> = {}
  const errors: string[] = []

  for (let i = 0; i < calendars.length; i += MAX_CONCURRENT_CALENDARS) {
    const batch = calendars.slice(i, i + MAX_CONCURRENT_CALENDARS)
    const promises = batch.map((calendar) =>
      fetchCalendarEvents(connection, { id: calendar.externalId, isPrimary: calendar.isPrimary }, window, syncCursors[calendar.externalId], allPages)
        .catch((err: unknown) => {
          // Re-throw auth errors — they affect all calendars
          if (err instanceof Error && (err.message === 'MICROSOFT_AUTH_EXPIRED' || err.message === 'MICROSOFT_PERMISSION_DENIED')) {
            throw err
          }
          // Per-calendar failures (400, 404, etc.) — log and continue
          const msg = err instanceof Error ? err.message : String(err)
          console.warn(`[microsoft] calendar ${calendar.externalId} sync failed: ${msg}`)
          errors.push(`calendar ${calendar.externalId.slice(0, 12)}…: ${msg.slice(0, 200)}`)
          return null
        })
    )

    const results = await Promise.all(promises)

    for (let j = 0; j < batch.length; j += 1) {
      const calendarId = batch[j].externalId
      const result = results[j]
      if (!result) continue // skipped due to per-calendar error

      allEvents.push(...result.events)

      if (result.cancelled.length > 0) {
        cancelledByCalendar[calendarId] = result.cancelled
      }

      if (result.newDeltaLink) {
        updatedSyncCursors[calendarId] = result.newDeltaLink
      }
    }
  }

  if (errors.length > 0 && allEvents.length === 0) {
    // All calendars failed — throw so the sync is marked as failed
    throw new Error(`All calendars failed: ${errors.join(' | ')}`)
  }

  return { events: allEvents, syncCursors: updatedSyncCursors, cancelledByCalendar, errors }
}

// ── Teams meeting creation ───────────────────────────────────────────────────

export async function createTeamsMeeting(
  connection: MicrosoftConnection,
  payload: {
    title: string
    startTime: string
    endTime: string
    timezone?: string
  }
): Promise<ConferencingResult> {
  const res = await fetch(`${GRAPH}/me/onlineMeetings`, {
    method: 'POST',
    headers: graphHeaders(connection.accessToken),
    body: JSON.stringify({
      subject: payload.title,
      startDateTime: payload.startTime,
      endDateTime: payload.endTime,
    }),
  })

  if (res.status === 401) throw new Error('MICROSOFT_AUTH_EXPIRED')

  if (res.status === 403) {
    return {
      type: 'teams',
      conferenceLink: null,
      conferenceId: null,
      conferenceHostLink: null,
      conferenceMetadata: {},
      status: 'failed',
      error: 'Teams meetings require a Microsoft 365 work or school account',
    }
  }

  if (!res.ok) {
    return {
      type: 'teams',
      conferenceLink: null,
      conferenceId: null,
      conferenceHostLink: null,
      conferenceMetadata: {},
      status: 'failed',
      error: `Microsoft Graph error: ${res.status}`,
    }
  }

  const data = (await res.json()) as {
    id: string
    joinWebUrl: string
    audioConferencing?: unknown
    chatInfo?: unknown
  }

  return {
    type: 'teams',
    conferenceLink: data.joinWebUrl,
    conferenceId: data.id,
    conferenceHostLink: null,
    conferenceMetadata: {
      meetingId: data.id,
      joinWebUrl: data.joinWebUrl,
      audioConferencing: data.audioConferencing ?? null,
      chatInfo: data.chatInfo ?? null,
    },
    status: 'success',
    error: null,
  }
}

// ── writeEventToMicrosoft ────────────────────────────────────────────────────

export type MicrosoftEventWritePayload = {
  title: string
  startTime: string
  endTime: string
  timezone?: string
  description?: string | null
  location?: string | null
  allDay?: boolean
  attendees?: string[]
  addTeams?: boolean
  reminderMinutes?: number[]
  category?: string
  recurrenceRule?: string | null
  /** Stable command-scoped key forwarded to Graph's transactionId field. */
  idempotencyKey?: string
}

export type MicrosoftEventWriteResult = {
  microsoftEventId: string
  webLink: string
  calendarId: string
  conferencing: ConferencingResult
}

function buildMicrosoftEventBody(
  payload: MicrosoftEventWritePayload,
  conferencing: ConferencingResult
): Record<string, unknown> {
  const ianaTimezone = payload.timezone ?? 'UTC'
  const hasTeams = conferencing.type === 'teams' && conferencing.status === 'success'
  const allDayStartDate = payload.allDay
    ? microsoftCalendarDate(payload.startTime, ianaTimezone)
    : null
  const allDayEndDate = payload.allDay
    ? microsoftCalendarDate(payload.endTime, ianaTimezone)
    : null

  const body: Record<string, unknown> = {
    subject: payload.title,
    body: {
      contentType: 'text',
      content: payload.description ?? '',
    },
    start: {
      dateTime: payload.allDay
        ? `${allDayStartDate}T00:00:00`
        : payload.startTime,
      timeZone: ianaTimezone,
    },
    end: {
      dateTime: payload.allDay
        ? `${allDayEndDate}T00:00:00`
        : payload.endTime,
      timeZone: ianaTimezone,
    },
    isAllDay: payload.allDay ?? false,
    isOnlineMeeting: hasTeams,
  }

  if (payload.idempotencyKey) {
    body.transactionId = payload.idempotencyKey.slice(0, 255)
  }

  if (payload.location) {
    body.location = { displayName: payload.location }
  }

  if (payload.category) {
    body.categories = [payload.category]
  }

  if (payload.reminderMinutes) {
    const minutes = payload.reminderMinutes[0]
    body.isReminderOn = minutes != null
    if (minutes != null) body.reminderMinutesBeforeStart = minutes
  }

  if ('recurrenceRule' in payload) {
    body.recurrence = payload.recurrenceRule
      ? buildMicrosoftGraphRecurrence({
          recurrenceRule: payload.recurrenceRule,
          startTime: payload.startTime,
          timezone: ianaTimezone,
        })
      : null
  }

  if (payload.attendees && payload.attendees.length > 0) {
    body.attendees = payload.attendees.map((email) => ({
      emailAddress: { address: email },
      type: 'required',
    }))
  }

  if (hasTeams) {
    body.onlineMeetingProvider = 'teamsForBusiness'
    if (conferencing.conferenceLink) {
      body.onlineMeeting = { joinUrl: conferencing.conferenceLink }
    }
  }

  return body
}

export async function writeEventToMicrosoft(
  connection: MicrosoftConnection,
  calendarId: string,
  payload: MicrosoftEventWritePayload
): Promise<MicrosoftEventWriteResult> {
  // Validate recurrence before creating a separate Teams resource. Unsupported
  // rules must fail without leaving an orphan meeting or silently losing clauses.
  if (payload.recurrenceRule) {
    buildMicrosoftGraphRecurrence({
      recurrenceRule: payload.recurrenceRule,
      startTime: payload.startTime,
      timezone: payload.timezone ?? 'UTC',
    })
  }

  // Step 1 — Create Teams meeting if requested
  let conferencing: ConferencingResult
  if (payload.addTeams) {
    conferencing = await createTeamsMeeting(connection, {
      title: payload.title,
      startTime: payload.startTime,
      endTime: payload.endTime,
      timezone: payload.timezone,
    })
  } else {
    conferencing = {
      type: 'none',
      conferenceLink: null,
      conferenceId: null,
      conferenceHostLink: null,
      conferenceMetadata: {},
      status: 'success',
      error: null,
    }
  }

  // Step 2 — Build and POST event
  const body = buildMicrosoftEventBody(payload, conferencing)
  const res = await graphFetch(
    connection.accessToken,
    `/me/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: 'POST', body: JSON.stringify(body) }
  )

  if (res.status === 404) throw new Error('MICROSOFT_CALENDAR_NOT_FOUND')
  if (!res.ok) throw new Error(`MICROSOFT_WRITE_FORBIDDEN`)

  const data = (await res.json()) as { id: string; webLink: string }

  return {
    microsoftEventId: data.id,
    webLink: data.webLink,
    calendarId,
    conferencing,
  }
}

export async function updateEventOnMicrosoft(
  connection: MicrosoftConnection,
  calendarId: string,
  microsoftEventId: string,
  payload: MicrosoftEventWritePayload
): Promise<MicrosoftEventWriteResult> {
  if (payload.recurrenceRule) {
    buildMicrosoftGraphRecurrence({
      recurrenceRule: payload.recurrenceRule,
      startTime: payload.startTime,
      timezone: payload.timezone ?? 'UTC',
    })
  }

  let conferencing: ConferencingResult
  if (payload.addTeams) {
    conferencing = await createTeamsMeeting(connection, {
      title: payload.title,
      startTime: payload.startTime,
      endTime: payload.endTime,
      timezone: payload.timezone,
    })
  } else {
    conferencing = {
      type: 'none',
      conferenceLink: null,
      conferenceId: null,
      conferenceHostLink: null,
      conferenceMetadata: {},
      status: 'success',
      error: null,
    }
  }

  const body = buildMicrosoftEventBody(payload, conferencing)
  const res = await graphFetch(
    connection.accessToken,
    `/me/events/${encodeURIComponent(microsoftEventId)}`,
    { method: 'PATCH', body: JSON.stringify(body) }
  )

  if (res.status === 404) throw new Error('MICROSOFT_EVENT_NOT_FOUND')
  if (!res.ok) throw new Error(`MICROSOFT_WRITE_FORBIDDEN`)

  const data = (await res.json()) as { id: string; webLink: string }

  return {
    microsoftEventId: data.id,
    webLink: data.webLink,
    calendarId,
    conferencing,
  }
}

export async function deleteEventFromMicrosoft(
  connection: MicrosoftConnection,
  microsoftEventId: string
): Promise<void> {
  const res = await fetch(`${GRAPH}/me/events/${encodeURIComponent(microsoftEventId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${connection.accessToken}`,
    },
  })

  if (res.status === 404) return
  if (res.status === 401) throw new Error('MICROSOFT_AUTH_EXPIRED')
  if (!res.ok) throw new Error(`MICROSOFT_API_ERROR:${res.status}`)
}

// ── Microsoft Mail send ──────────────────────────────────────────────────

export type MicrosoftMailPayload = {
  to: string[]
  cc?: string[]
  bcc?: string[]
  subject: string
  body: string
  bodyHtml?: string
  saveToSentItems?: boolean
  attachments?: Array<{ filename: string; mimeType: string; contentBase64: string }>
}

export type MicrosoftMailResult = {
  success: true
}

export type MicrosoftDraftResult = {
  draftId: string
}

function buildMailRecipients(emails: string[]): Array<{ emailAddress: { address: string } }> {
  return emails.map((address) => ({ emailAddress: { address } }))
}

function buildMicrosoftMailMessage(
  payload: MicrosoftMailPayload
): Record<string, unknown> {
  const message: Record<string, unknown> = {
    subject: payload.subject,
    body: {
      contentType: payload.bodyHtml ? 'html' : 'text',
      content: payload.bodyHtml ?? payload.body,
    },
    toRecipients: buildMailRecipients(payload.to),
  }

  if (payload.cc && payload.cc.length > 0) {
    message.ccRecipients = buildMailRecipients(payload.cc)
  }
  if (payload.bcc && payload.bcc.length > 0) {
    message.bccRecipients = buildMailRecipients(payload.bcc)
  }
  if (payload.attachments && payload.attachments.length > 0) {
    message.attachments = payload.attachments.map((att) => ({
      '@odata.type': '#microsoft.graph.fileAttachment',
      name: att.filename,
      contentType: att.mimeType,
      contentBytes: att.contentBase64,
    }))
  }

  return message
}

export async function sendMicrosoftMail(
  connection: MicrosoftConnection,
  payload: MicrosoftMailPayload
): Promise<MicrosoftMailResult> {
  const message = buildMicrosoftMailMessage(payload)

  const res = await graphFetch(connection.accessToken, '/me/sendMail', {
    method: 'POST',
    body: JSON.stringify({
      message,
      saveToSentItems: payload.saveToSentItems ?? true,
    }),
  })

  if (!res.ok && res.status !== 202) {
    throw new Error(`MICROSOFT_MAIL_ERROR:${res.status}`)
  }

  return { success: true }
}

export async function createMicrosoftDraft(
  connection: MicrosoftConnection,
  payload: MicrosoftMailPayload
): Promise<MicrosoftDraftResult> {
  const res = await graphFetch(connection.accessToken, '/me/messages', {
    method: 'POST',
    body: JSON.stringify(buildMicrosoftMailMessage(payload)),
  })

  if (!res.ok) {
    throw new Error(`MICROSOFT_MAIL_ERROR:${res.status}`)
  }

  const data = (await res.json()) as { id: string }
  return { draftId: data.id }
}

// ── markCancelledEvents ──────────────────────────────────────────────────────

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
    .eq('provider', 'microsoft')
    .eq('external_calendar_id', calendarId)
    .in('external_event_id', cancelledEventIds)
    .select('id')

  if (error) throw error

  return data?.length ?? 0
}

// ── getDefaultMicrosoftCalendarId ────────────────────────────────────────────

export async function getDefaultMicrosoftCalendarId(
  supabase: SupabaseClient<Database>,
  userId: string,
  connection?: MicrosoftConnection | null
): Promise<string | null> {
  // First try the DB
  const { data: row } = await supabase
    .from('external_calendars')
    .select('external_id')
    .eq('user_id', userId)
    .eq('provider', 'microsoft')
    .eq('is_primary', true)
    .limit(1)
    .maybeSingle()

  if (row?.external_id) return row.external_id

  // Fall back to Graph API
  if (!connection) return null

  try {
    const res = await graphFetch(
      connection.accessToken,
      '/me/calendars?$filter=isDefaultCalendar eq true&$select=id'
    )
    if (!res.ok) return null
    const data = (await res.json()) as { value?: Array<{ id: string }> }
    return data.value?.[0]?.id ?? null
  } catch {
    return null
  }
}
