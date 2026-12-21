import type { ConferencingResult } from '@/lib/integrations/types'
import type { GoogleEventWritePayload, GoogleEventWriteResult, ProviderBusyWindow } from '@/lib/integrations/google'
import { dateInZone, wallTimeInZone, wallTimeToInstant } from './wallTime'

/**
 * ScholarCal's Calendar calls, made through Google's Calendar MCP server (SEC-015).
 *
 * The tool names and arguments follow Google's Calendar MCP reference:
 * create_event, update_event, delete_event, get_event and list_events. Their answers are read defensively,
 * because the reference does not say whether a result arrives as structured
 * content or as JSON text, and parts of it are marked Developer Preview.
 */
export interface McpToolCaller {
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>
}

type DateOrDateTime = { date?: string; dateTime?: string; timeZone?: string }

export type McpCalendarEvent = {
  id?: string
  status?: string
  htmlLink?: string
  summary?: string
  start?: DateOrDateTime
  end?: DateOrDateTime
  recurrence?: string[]
  recurringEventId?: string
  availability?: string
  transparency?: string
  attendees?: Array<{ email?: string; self?: boolean; organizer?: boolean; responseStatus?: string }>
  conferenceData?: { videoEntryPoint?: { uri?: string }; conferenceId?: string }
}

/** A repeating event came back as its series, so its times in the window are unknown. */
export class GoogleMcpUnexpandedSeriesError extends Error {
  constructor() {
    super('A repeating event came back without its occurrences, so this calendar could not be checked.')
    this.name = 'GoogleMcpUnexpandedSeriesError'
  }
}

const LIST_PAGE_SIZE = 250
/** At most this many pages per calendar per check, so one check cannot drain the daily MCP quota. */
const LIST_MAX_PAGES = 4

function eventOf(value: unknown): McpCalendarEvent {
  const record = (value ?? {}) as Record<string, unknown>
  const nested = record.event
  return (nested && typeof nested === 'object' ? nested : record) as McpCalendarEvent
}

function meetConferencing(event: McpCalendarEvent, requested: boolean): ConferencingResult {
  if (!requested) {
    return { type: 'none', conferenceLink: null, conferenceId: null, conferenceHostLink: null, conferenceMetadata: {}, status: 'success', error: null }
  }
  const link = event.conferenceData?.videoEntryPoint?.uri ?? null
  return {
    type: 'meet',
    conferenceLink: link,
    conferenceId: event.conferenceData?.conferenceId ?? null,
    conferenceHostLink: null,
    conferenceMetadata: { meetingCode: event.conferenceData?.conferenceId ?? null, via: 'google_calendar_mcp' },
    status: link ? 'success' : 'pending',
    error: null,
  }
}

function instantOf(value: DateOrDateTime | undefined, fallbackZone: string): string | null {
  if (!value) return null
  if (value.dateTime) {
    const parsed = new Date(value.dateTime)
    if (!Number.isNaN(parsed.getTime()) && /([zZ]|[+-]\d{2}:\d{2})$/.test(value.dateTime)) return parsed.toISOString()
    return wallTimeToInstant(value.dateTime.slice(0, 19), value.timeZone || fallbackZone)
  }
  if (value.date) return wallTimeToInstant(value.date, value.timeZone || fallbackZone)
  return null
}

/**
 * The busy interval an event blocks, or null when it blocks nothing. Matches
 * what Google's free/busy answer counted: cancelled events, events marked
 * free, and invitations the owner declined do not block time.
 */
export function eventBusyWindow(event: McpCalendarEvent, calendarId: string, fallbackZone: string): ProviderBusyWindow | null {
  if (event.status === 'cancelled') return null
  const availability = (event.availability ?? '').toUpperCase()
  if (availability === 'AVAILABILITY_FREE' || availability === 'FREE') return null
  if (!availability && event.transparency === 'transparent') return null
  if (event.attendees?.some((attendee) => attendee.self && attendee.responseStatus === 'declined')) return null
  const start = instantOf(event.start, fallbackZone)
  const end = instantOf(event.end, fallbackZone)
  if (!start || !end || end <= start) return null
  return { calendarId, start, end }
}

export class GoogleCalendarMcp {
  constructor(private readonly tools: McpToolCaller) {}

  /** create_event arguments for a ScholarCal event. Exported for tests. */
  static createEventArgs(calendarId: string, payload: GoogleEventWritePayload): Record<string, unknown> {
    const timeZone = payload.timezone || 'UTC'
    const args: Record<string, unknown> = {
      calendarId,
      summary: payload.title,
      timeZone,
    }
    if (payload.allDay) {
      args.allDay = true
      args.startTime = `${dateInZone(payload.startTime, timeZone)}T00:00:00`
      args.endTime = `${dateInZone(payload.endTime, timeZone)}T00:00:00`
    } else {
      args.startTime = wallTimeInZone(payload.startTime, timeZone)
      args.endTime = wallTimeInZone(payload.endTime, timeZone)
    }
    if (payload.description != null) args.description = payload.description
    if (payload.location != null) args.location = payload.location
    if (payload.colorId) args.colorId = payload.colorId
    if (payload.reminderMinutes) {
      // Same rule as the REST body: an explicit list, even an empty one, replaces the defaults.
      args.useDefaultReminders = false
      args.overrideReminders = payload.reminderMinutes.map((minutes) => ({ method: 'popup', minutes }))
    }
    if (payload.recurrenceRule) {
      args.recurrenceData = [payload.recurrenceRule.startsWith('RRULE:') ? payload.recurrenceRule : `RRULE:${payload.recurrenceRule}`]
    }
    const attendees = payload.attendees?.filter(Boolean) ?? []
    if (attendees.length > 0) {
      args.attendees = attendees.map((email) => ({ email }))
      args.notificationLevel = 'ALL'
    } else {
      args.notificationLevel = 'NONE'
    }
    if (payload.addMeet) args.addGoogleMeetUrl = true
    return args
  }

  async updateEvent(calendarId: string, eventId: string, payload: GoogleEventWritePayload): Promise<GoogleEventWriteResult> {
    const { attendees: _attendees, recurrenceData, ...args } = GoogleCalendarMcp.createEventArgs(calendarId, payload)
    // MCP updates accept attendee deltas and have no field to change a recurrence rule.
    if (_attendees || recurrenceData) {
      const existing = eventOf(await this.tools.callTool('get_event', { calendarId, eventId }))
      if (existing.id !== eventId || existing.status === 'cancelled') throw new Error('GOOGLE_EVENT_NOT_FOUND')
      if (Array.isArray(recurrenceData) && !recurrenceData.every((rule) => existing.recurrence?.includes(rule))) {
        throw new Error('GOOGLE_MCP_RECURRENCE_UNSUPPORTED')
      }
      if (Array.isArray(_attendees)) {
        const current = new Set((existing.attendees ?? []).flatMap(({ email }) => email ? [email.toLowerCase()] : []))
        const wanted = new Set((payload.attendees ?? []).map((email) => email.toLowerCase()))
        args.addedAttendees = _attendees.filter(({ email }) => !current.has(email.toLowerCase()))
        args.removedAttendeeEmails = (existing.attendees ?? []).flatMap(({ email, self, organizer }) =>
          email && !self && !organizer && !wanted.has(email.toLowerCase()) ? [email] : [])
      }
    }
    args.allDay = payload.allDay
    const event = eventOf(await this.tools.callTool('update_event', { ...args, eventId }))
    if (event.id !== eventId) throw new Error('GOOGLE_MCP_UPDATE_UNCONFIRMED')
    let conferencing = meetConferencing(event, payload.addMeet === true)
    if (conferencing.status === 'pending') {
      try {
        conferencing = await this.pollConferencing(calendarId, eventId)
      } catch {
        // Google acknowledged the update. A failed Meet lookup leaves it pending.
      }
    }
    return { googleEventId: eventId, htmlLink: event.htmlLink ?? '', calendarId, conferencing }
  }

  async deleteEvent(calendarId: string, eventId: string): Promise<void> {
    const event = eventOf(await this.tools.callTool('delete_event', { calendarId, eventId, notificationLevel: 'NONE' }))
    if (event.id !== eventId || event.status !== 'cancelled') throw new Error('GOOGLE_MCP_DELETE_UNCONFIRMED')
  }

  async createEvent(calendarId: string, payload: GoogleEventWritePayload): Promise<GoogleEventWriteResult> {
    const event = eventOf(await this.tools.callTool('create_event', GoogleCalendarMcp.createEventArgs(calendarId, payload)))
    if (!event.id) throw new Error('GOOGLE_MCP_CREATE_EVENT_NO_ID')
    return {
      googleEventId: event.id,
      htmlLink: event.htmlLink ?? '',
      calendarId,
      conferencing: meetConferencing(event, payload.addMeet === true),
    }
  }

  /**
   * An event an earlier attempt of the same write already created.
   *
   * create_event takes no caller-chosen id, so the REST path's deterministic
   * event id cannot make a retry safe. A retry looks first for an event with
   * the same title, start and end on that calendar and adopts it.
   */
  async findCreatedEvent(calendarId: string, payload: GoogleEventWritePayload): Promise<GoogleEventWriteResult | null> {
    const timeZone = payload.timezone || 'UTC'
    const { events } = await this.listEvents(calendarId, { start: new Date(payload.startTime), end: new Date(payload.endTime) }, 1)
    const wantedStart = new Date(payload.startTime).getTime()
    const wantedEnd = new Date(payload.endTime).getTime()
    const match = events.find((event) => {
      if (event.status === 'cancelled' || event.summary !== payload.title || !event.id) return false
      if (payload.allDay) return event.start?.date === dateInZone(payload.startTime, timeZone)
      const start = instantOf(event.start, timeZone)
      const end = instantOf(event.end, timeZone)
      return start !== null && end !== null && new Date(start).getTime() === wantedStart && new Date(end).getTime() === wantedEnd
    })
    if (!match?.id) return null
    return {
      googleEventId: match.id,
      htmlLink: match.htmlLink ?? '',
      calendarId,
      conferencing: meetConferencing(match, payload.addMeet === true),
    }
  }

  /** Reads an event again, for a Meet link that was still being made. */
  async getConferencing(calendarId: string, eventId: string): Promise<ConferencingResult> {
    const event = eventOf(await this.tools.callTool('get_event', { calendarId, eventId }))
    return meetConferencing(event, true)
  }

  /** Same as the REST pollMeetStatus: a few reads while Meet finishes the link. */
  async pollConferencing(calendarId: string, eventId: string, attempts = 3, delayMs = 800): Promise<ConferencingResult> {
    let last = meetConferencing({}, true)
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      last = await this.getConferencing(calendarId, eventId)
      if (last.status !== 'pending') return last
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
    return last
  }

  /** The write result for an event an earlier attempt already recorded. */
  async existingWrite(calendarId: string, eventId: string, addMeet: boolean): Promise<GoogleEventWriteResult | null> {
    const event = eventOf(await this.tools.callTool('get_event', { calendarId, eventId }))
    if (!event.id || event.status === 'cancelled') return null
    return { googleEventId: event.id, htmlLink: event.htmlLink ?? '', calendarId, conferencing: meetConferencing(event, addMeet) }
  }

  async listEvents(calendarId: string, window: { start: Date; end: Date }, maxPages = LIST_MAX_PAGES): Promise<{ events: McpCalendarEvent[]; timeZone: string }> {
    const events: McpCalendarEvent[] = []
    let timeZone = 'UTC'
    let pageToken: string | undefined
    for (let page = 0; page < maxPages; page += 1) {
      const result = (await this.tools.callTool('list_events', {
        calendarId,
        // Asked for in UTC so the window needs no zone of its own.
        startTime: wallTimeInZone(window.start.toISOString(), 'UTC'),
        endTime: wallTimeInZone(window.end.toISOString(), 'UTC'),
        timeZone: 'UTC',
        pageSize: LIST_PAGE_SIZE,
        orderBy: 'startTime',
        ...(pageToken ? { pageToken } : {}),
      })) as { events?: unknown[]; nextPageToken?: string; timeZone?: string }
      if (typeof result.timeZone === 'string' && result.timeZone) timeZone = result.timeZone
      events.push(...(result.events ?? []).map(eventOf))
      if (!result.nextPageToken) return { events, timeZone }
      pageToken = result.nextPageToken
    }
    throw new Error('GOOGLE_MCP_TOO_MANY_EVENTS')
  }

  /**
   * Busy time on each calendar in the window. Fails closed: a calendar it
   * cannot read completely throws, so the caller reports the check as failed
   * instead of calling a busy time free.
   */
  async busyWindows(calendarIds: string[], window: { start: Date; end: Date }): Promise<ProviderBusyWindow[]> {
    const busy: ProviderBusyWindow[] = []
    for (const calendarId of calendarIds) {
      const { events, timeZone } = await this.listEvents(calendarId, window)
      for (const event of events) {
        if ((event.recurrence?.length ?? 0) > 0 && !event.recurringEventId) throw new GoogleMcpUnexpandedSeriesError()
        const interval = eventBusyWindow(event, calendarId, timeZone)
        if (interval) busy.push(interval)
      }
    }
    return busy
  }
}
