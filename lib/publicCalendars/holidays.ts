const DEFAULT_US_HOLIDAY_CALENDAR_ID = 'en.usa#holiday@group.v.calendar.google.com'
const CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6h

type CachedHolidayPayload = {
  events: PublicHolidayEvent[]
  fetchedAt: string
}

type GoogleCalendarEvent = {
  id?: string
  summary?: string
  description?: string
  location?: string
  status?: string
  start?: {
    dateTime?: string
    date?: string
  }
  end?: {
    dateTime?: string
    date?: string
  }
}

type GoogleCalendarEventsResponse = {
  items?: GoogleCalendarEvent[]
}

export type PublicHolidayEvent = {
  id: string
  provider: 'google'
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  all_day: boolean
  status: string
  source_type: 'event'
  source_type_label: 'event'
  external_event_id: string
  external_calendar_id: string
  source_metadata: Record<string, unknown>
}

const cache = new Map<string, { expiresAt: number; payload: CachedHolidayPayload }>()

function normalizeAllDay(dateString: string): string {
  return new Date(`${dateString}T00:00:00.000Z`).toISOString()
}

function mapGoogleEventToHoliday(event: GoogleCalendarEvent, calendarId: string): PublicHolidayEvent | null {
  const externalEventId = event.id
  const title = event.summary?.trim()
  if (!externalEventId || !title) return null

  const startDateTime = event.start?.dateTime
  const endDateTime = event.end?.dateTime
  const allDayStart = event.start?.date
  const allDayEnd = event.end?.date

  const allDay = Boolean(allDayStart && allDayEnd)
  const startTime = allDay
    ? normalizeAllDay(allDayStart!)
    : (startDateTime ? new Date(startDateTime).toISOString() : null)
  const endTime = allDay
    ? normalizeAllDay(allDayEnd!)
    : (endDateTime ? new Date(endDateTime).toISOString() : null)

  if (!startTime || !endTime) return null

  return {
    id: `public-holiday:${calendarId}:${externalEventId}`,
    provider: 'google',
    title,
    description: event.description ?? null,
    location: event.location ?? null,
    start_time: startTime,
    end_time: endTime,
    all_day: allDay,
    status: event.status ?? 'confirmed',
    source_type: 'event',
    source_type_label: 'event',
    external_event_id: externalEventId,
    external_calendar_id: calendarId,
    source_metadata: {
      kind: 'public_holiday',
      public_calendar: true,
      calendar_id: calendarId,
    },
  }
}

export async function fetchPublicHolidayEvents(params: {
  startIso: string
  endIso: string
  calendarId?: string
}): Promise<{ events: PublicHolidayEvent[]; cached: boolean; fetchedAt: string }> {
  const key = process.env.GOOGLE_API_KEY
  if (!key) throw new Error('GOOGLE_API_KEY is not configured')

  const calendarId = params.calendarId?.trim() || DEFAULT_US_HOLIDAY_CALENDAR_ID
  const cacheKey = `${calendarId}|${params.startIso}|${params.endIso}`
  const now = Date.now()
  const cached = cache.get(cacheKey)
  if (cached && cached.expiresAt > now) {
    return {
      events: cached.payload.events,
      cached: true,
      fetchedAt: cached.payload.fetchedAt,
    }
  }

  const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`)
  url.searchParams.set('timeMin', params.startIso)
  url.searchParams.set('timeMax', params.endIso)
  url.searchParams.set('singleEvents', 'true')
  url.searchParams.set('orderBy', 'startTime')
  url.searchParams.set('maxResults', '250')
  url.searchParams.set('key', key)

  const response = await fetch(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  })

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    throw new Error(`Google public calendar request failed (${response.status}): ${body}`)
  }

  const data = await response.json() as GoogleCalendarEventsResponse
  const events = (data.items ?? [])
    .map((item) => mapGoogleEventToHoliday(item, calendarId))
    .filter((item): item is PublicHolidayEvent => Boolean(item))
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())

  const fetchedAt = new Date().toISOString()
  cache.set(cacheKey, {
    expiresAt: now + CACHE_TTL_MS,
    payload: { events, fetchedAt },
  })

  return { events, cached: false, fetchedAt }
}
