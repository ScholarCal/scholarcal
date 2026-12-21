import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  listCalendars,
  listEvents,
  ensureFreshToken,
  writeEventToMicrosoft,
  updateEventOnMicrosoft,
  deleteEventFromMicrosoft,
  createTeamsMeeting,
  type MicrosoftConnection,
} from './microsoft'

const MOCK_MICROSOFT_CONNECTION: MicrosoftConnection = {
  id: 'msconn-1',
  userId: 'user-1',
  accessToken: 'eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.mock',
  refreshToken: '0.AAAA.mock-refresh-token',
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  syncCursor: null,
  tenantId: '9da287a2-a1e0-4e9f-87be-0f6cfb4e7353',
}

const MOCK_CALENDAR = {
  id: 'AAMkAGI2TGuLAAA=',
  name: 'Calendar',
  hexColor: '#0078D4',
  isDefaultCalendar: true,
  canEdit: true,
}

const MOCK_SECONDARY_CALENDAR = {
  id: 'AAMkAGI2TGuLBBB=',
  name: 'Work Calendar',
  hexColor: '#7B83EB',
  isDefaultCalendar: false,
  canEdit: false,
}

const PRIMARY_CALENDAR_TARGET = [{ externalId: MOCK_CALENDAR.id, isPrimary: true }]
const SECONDARY_CALENDAR_TARGET = [{ externalId: MOCK_SECONDARY_CALENDAR.id, isPrimary: false }]

const MOCK_EVENT = {
  id: 'AAMkAGI2EVT001',
  subject: 'Team Standup',
  start: { dateTime: '2026-03-02T14:00:00.0000000', timeZone: 'UTC' },
  end: { dateTime: '2026-03-02T15:00:00.0000000', timeZone: 'UTC' },
  body: { contentType: 'text', content: 'Daily standup' },
  location: { displayName: 'Room 201' },
  isAllDay: false,
  isCancelled: false,
  isOnlineMeeting: false,
  onlineMeeting: null,
  sensitivity: 'normal',
  showAs: 'busy',
  seriesMasterId: null,
  lastModifiedDateTime: '2026-03-01T10:00:00Z',
}

const MOCK_CANCELLED_EVENT = {
  id: 'AAMkAGI2EVT002',
  isCancelled: true,
  start: { dateTime: '2026-03-03T10:00:00.0000000', timeZone: 'UTC' },
  end: { dateTime: '2026-03-03T11:00:00.0000000', timeZone: 'UTC' },
}

type MockResponseOptions = {
  status?: number
}

function createMockResponse(data: unknown, options: MockResponseOptions = {}): Response {
  const status = options.status ?? 200
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    headers: new Map(),
  } as unknown as Response
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('crypto', { randomUUID: () => `uuid-${Math.random().toString(36).slice(2)}` })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('microsoft.ts', () => {
  it('AST-038 follows live calendar pages beyond the sync worker limit', async () => {
    for (let page = 0; page < 20; page++) {
      fetchMock.mockResolvedValueOnce(createMockResponse({ value: [], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendarView?page=' + (page + 1) }))
    }
    fetchMock.mockResolvedValueOnce(createMockResponse({ value: [MOCK_EVENT] }))
    const result = await listEvents(MOCK_MICROSOFT_CONNECTION, PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') }, {}, true)
    expect(result.events).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(21)
  })

  it('TC-MS-01: listCalendars — default calendar flagged as primary', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ value: [MOCK_CALENDAR, MOCK_SECONDARY_CALENDAR] })
    )

    const result = await listCalendars(MOCK_MICROSOFT_CONNECTION)
    expect(result).toHaveLength(2)
    const primary = result.find((c) => c.isPrimary)
    expect(primary?.name).toBe('Calendar')
    expect(primary?.color).toBe('#0078D4')

    const secondary = result.find((c) => !c.isPrimary)
    expect(secondary?.isReadOnly).toBe(true)
    expect(secondary?.name).toBe('Work Calendar')
  })

  it('TC-MS-02: listCalendars — 401 throws MICROSOFT_AUTH_EXPIRED', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 401 }))
    await expect(listCalendars(MOCK_MICROSOFT_CONNECTION)).rejects.toThrow('MICROSOFT_AUTH_EXPIRED')
  })

  it('TC-MS-03: listEvents — full sync path (no delta link)', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        value: [{ ...MOCK_EVENT, attendees: [{ emailAddress: { address: 'guest@example.org' }, status: { response: 'tentativelyAccepted' } }] }],
      })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].title).toBe('Team Standup')
    expect(result.events[0].provider).toBe('microsoft')
    expect(result.events[0].sourceMetadata.attendees).toEqual([{ email: 'guest@example.org', status: 'tentative' }])
    expect(result.events[0].location).toBe('Room 201')
    const fetchedUrl = fetchMock.mock.calls[0][0] as string
    const requestInit = fetchMock.mock.calls[0][1] as RequestInit | undefined
    expect(fetchedUrl).toContain('/me/calendar/calendarView')
    expect(fetchedUrl).toContain('startDateTime=')
    expect(fetchedUrl).toContain('endDateTime=')
    expect((requestInit?.headers as Record<string, string>)?.Prefer).toContain('odata.maxpagesize=50')
    expect(result.syncCursors[MOCK_CALENDAR.id]).toBeUndefined()
  })

  it('TC-MS-04: listEvents — delta sync path', async () => {
    const deltaLink = 'https://graph.microsoft.com/v1.0/me/calendars/AAMkAGI2TGuLAAA=/events/delta?$deltatoken=prev123'

    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        value: [MOCK_EVENT],
        '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/calendars/AAMkAGI2TGuLAAA=/events/delta?$deltatoken=new456',
      })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      { [MOCK_CALENDAR.id]: deltaLink }
    )

    expect(result.events).toHaveLength(1)
    expect(result.syncCursors[MOCK_CALENDAR.id]).toContain('deltatoken=new456')

    // Should have used the deltaLink URL directly
    const fetchedUrl = fetchMock.mock.calls[0][0] as string
    expect(fetchedUrl).toContain('deltatoken=prev123')
  })

  it('TC-MS-05: listEvents — 410 fallback to full sync', async () => {
    const staleLink = 'https://graph.microsoft.com/v1.0/me/calendars/AAMkAGI2TGuLAAA=/events/delta?$deltatoken=stale'

    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 410 }))
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        value: [MOCK_EVENT]
      })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      { [MOCK_CALENDAR.id]: staleLink }
    )

    expect(result.events).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // First call used stale deltaLink
    const firstUrl = fetchMock.mock.calls[0][0] as string
    expect(firstUrl).toContain('deltatoken=stale')

    // Second call falls back to the primary mailbox full-window list endpoint
    const secondUrl = fetchMock.mock.calls[1][0] as string
    expect(secondUrl).toContain('/me/calendar/calendarView')
    expect(secondUrl).toContain('startDateTime=')
    expect(secondUrl).toContain('endDateTime=')
    expect(secondUrl).not.toContain('deltatoken')
  })

  it('TC-MS-05b: listEvents — secondary calendar 410 fallback uses scoped calendarView endpoint', async () => {
    const staleLink = `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(MOCK_SECONDARY_CALENDAR.id)}/calendarView/delta?$deltatoken=stale-secondary`

    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 410 }))
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        value: [MOCK_EVENT],
      })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      SECONDARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      { [MOCK_SECONDARY_CALENDAR.id]: staleLink }
    )

    expect(result.events).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const firstUrl = fetchMock.mock.calls[0][0] as string
    expect(firstUrl).toContain('deltatoken=stale-secondary')

    const secondUrl = fetchMock.mock.calls[1][0] as string
    expect(secondUrl).toContain(`/me/calendars/${encodeURIComponent(MOCK_SECONDARY_CALENDAR.id)}/calendarView`)
    expect(secondUrl).toContain('startDateTime=')
    expect(secondUrl).toContain('endDateTime=')
    expect(secondUrl).not.toContain('deltatoken')
  })

  it('TC-MS-06: Cancelled events captured separately', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        value: [MOCK_EVENT, MOCK_CANCELLED_EVENT],
        '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/delta?$deltatoken=aftercancel',
      })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].externalEventId).toBe('AAMkAGI2EVT001')
    expect(result.cancelledByCalendar[MOCK_CALENDAR.id]).toContain('AAMkAGI2EVT002')
  })

  it('TC-MS-07: All-day event transform', async () => {
    const allDayEvent = {
      id: 'AAMkAGI2EVT_ALLDAY',
      subject: 'Holiday',
      start: { dateTime: '2026-03-05T00:00:00.0000000', timeZone: 'UTC' },
      end: { dateTime: '2026-03-06T00:00:00.0000000', timeZone: 'UTC' },
      body: { contentType: 'text', content: '' },
      isAllDay: true,
      isCancelled: false,
    }

    fetchMock.mockResolvedValueOnce(
      createMockResponse({ value: [allDayEvent], '@odata.deltaLink': 'https://graph.microsoft.com/delta?$deltatoken=x' })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].allDay).toBe(true)
    expect(result.events[0].startTime).toContain('2026-03-05')
    expect(result.events[0].endTime).toContain('2026-03-06')
  })

  it('TC-MS-08: ensureFreshToken — skips refresh when fresh', async () => {
    const freshConnection: MicrosoftConnection = {
      ...MOCK_MICROSOFT_CONNECTION,
      tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }

    const mockSupabase = {} as Parameters<typeof ensureFreshToken>[0]
    const result = await ensureFreshToken(mockSupabase, freshConnection)

    expect(result).toBe(freshConnection)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('TC-MS-09: ensureFreshToken — refreshes when close to expiry', async () => {
    const expiringConnection: MicrosoftConnection = {
      ...MOCK_MICROSOFT_CONNECTION,
      tokenExpiresAt: new Date(Date.now() + 3 * 60 * 1000).toISOString(),
    }

    fetchMock.mockResolvedValueOnce(
      createMockResponse({ access_token: 'new_ms_token', expires_in: 3600 })
    )

    const maybeSingle = vi.fn().mockResolvedValue({ data: { id: 'integration-1' }, error: null })
    const select = vi.fn().mockReturnValue({ maybeSingle })
    const eqToken = vi.fn().mockReturnValue({ select })
    const eqId = vi.fn().mockReturnValue({ eq: eqToken })
    const mockUpdate = vi.fn().mockReturnValue({ eq: eqId })
    const mockSupabase = {
      from: vi.fn().mockReturnValue({ update: mockUpdate }),
    } as unknown as Parameters<typeof ensureFreshToken>[0]

    const result = await ensureFreshToken(mockSupabase, expiringConnection)

    expect(result.accessToken).toBe('new_ms_token')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const fetchedUrl = fetchMock.mock.calls[0][0] as string
    expect(fetchedUrl).toContain('login.microsoftonline.com')
    expect(fetchedUrl).toContain('oauth2/v2.0/token')
  })

  it('TC-MS-10: writeEventToMicrosoft — returns microsoftEventId', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'AAMkAGI2NEW_EVT', webLink: 'https://outlook.office.com/owa/?ItemID=abc' })
    )

    const result = await writeEventToMicrosoft(MOCK_MICROSOFT_CONNECTION, MOCK_CALENDAR.id, {
      title: 'Test Event',
      startTime: '2026-03-10T10:00:00Z',
      endTime: '2026-03-10T11:00:00Z',
    })

    expect(result.microsoftEventId).toBe('AAMkAGI2NEW_EVT')
    expect(result.webLink).toBe('https://outlook.office.com/owa/?ItemID=abc')
    expect(result.calendarId).toBe(MOCK_CALENDAR.id)
    expect(result.conferencing.type).toBe('none')
  })

  it('TC-MS-10b: create maps bounded recurrence into the Microsoft Graph body', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'AAMkAGI2SERIES', webLink: 'https://outlook.office.com/series' })
    )

    await writeEventToMicrosoft(MOCK_MICROSOFT_CONNECTION, MOCK_CALENDAR.id, {
      title: 'August office hours',
      startTime: '2026-08-04T02:00:00Z',
      endTime: '2026-08-04T04:00:00Z',
      timezone: 'America/Jamaica',
      recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO,FR;UNTIL=20260831',
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.recurrence).toEqual({
      pattern: {
        type: 'weekly',
        interval: 1,
        daysOfWeek: ['monday', 'friday'],
        firstDayOfWeek: 'monday',
      },
      range: {
        type: 'endDate',
        startDate: '2026-08-03',
        endDate: '2026-08-31',
        recurrenceTimeZone: 'America/Jamaica',
      },
    })
  })

  it('TC-MS-10c: update maps recurrence and preserves the provider event identity', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'AAMkAGI2SERIES', webLink: 'https://outlook.office.com/series' })
    )

    const result = await updateEventOnMicrosoft(
      MOCK_MICROSOFT_CONNECTION,
      MOCK_CALENDAR.id,
      'AAMkAGI2SERIES',
      {
        title: 'Updated office hours',
        startTime: '2026-08-03T14:00:00Z',
        endTime: '2026-08-03T15:00:00Z',
        timezone: 'America/New_York',
        recurrenceRule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;COUNT=9',
      }
    )

    expect(result.microsoftEventId).toBe('AAMkAGI2SERIES')
    expect(fetchMock.mock.calls[0][0]).toContain('/me/events/AAMkAGI2SERIES')
    expect(fetchMock.mock.calls[0][1].method).toBe('PATCH')
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.recurrence).toMatchObject({
      pattern: {
        type: 'weekly',
        interval: 2,
        daysOfWeek: ['monday', 'friday'],
      },
      range: {
        type: 'numbered',
        startDate: '2026-08-03',
        numberOfOccurrences: 9,
      },
    })
  })

  it('TC-MS-10d: all-day writes keep exclusive local-date boundaries', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'AAMkAGI2ALLDAY', webLink: 'https://outlook.office.com/all-day' })
    )

    await writeEventToMicrosoft(MOCK_MICROSOFT_CONNECTION, MOCK_CALENDAR.id, {
      title: 'Tokyo holiday',
      startTime: '2026-08-04T15:00:00Z',
      endTime: '2026-08-05T15:00:00Z',
      timezone: 'Asia/Tokyo',
      allDay: true,
    })

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(body.start).toEqual({ dateTime: '2026-08-05T00:00:00', timeZone: 'Asia/Tokyo' })
    expect(body.end).toEqual({ dateTime: '2026-08-06T00:00:00', timeZone: 'Asia/Tokyo' })
    expect(body.isAllDay).toBe(true)
  })

  it('TC-MS-10e: unsupported recurrence fails before Teams or event side effects', async () => {
    await expect(writeEventToMicrosoft(MOCK_MICROSOFT_CONNECTION, MOCK_CALENDAR.id, {
      title: 'Unsupported series',
      startTime: '2026-08-03T14:00:00Z',
      endTime: '2026-08-03T15:00:00Z',
      timezone: 'UTC',
      recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO;BYMONTH=8;COUNT=4',
      addTeams: true,
    })).rejects.toThrow('MICROSOFT_RECURRENCE_UNSUPPORTED')

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('TC-MS-11: writeEventToMicrosoft with addTeams — Teams meeting created first', async () => {
    // First call: createTeamsMeeting
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        id: 'teams-meeting-001',
        joinWebUrl: 'https://teams.microsoft.com/l/meetup-join/abc',
        audioConferencing: null,
        chatInfo: null,
      })
    )
    // Second call: POST event
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'AAMkAGI2TEAMS_EVT', webLink: 'https://outlook.office.com/owa/?ItemID=teams' })
    )

    const result = await writeEventToMicrosoft(MOCK_MICROSOFT_CONNECTION, MOCK_CALENDAR.id, {
      title: 'Teams Standup',
      startTime: '2026-03-10T10:00:00Z',
      endTime: '2026-03-10T10:30:00Z',
      addTeams: true,
    })

    expect(result.microsoftEventId).toBe('AAMkAGI2TEAMS_EVT')
    expect(result.conferencing.type).toBe('teams')
    expect(result.conferencing.status).toBe('success')
    expect(result.conferencing.conferenceLink).toBe('https://teams.microsoft.com/l/meetup-join/abc')
    expect(result.conferencing.conferenceId).toBe('teams-meeting-001')

    // Verify two fetch calls: Teams meeting, then event creation
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const firstUrl = fetchMock.mock.calls[0][0] as string
    expect(firstUrl).toContain('/me/onlineMeetings')
    const secondUrl = fetchMock.mock.calls[1][0] as string
    expect(secondUrl).toContain('/events')
  })

  it('TC-MS-12: createTeamsMeeting — 403 returns graceful failure (personal account)', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 403 }))

    const result = await createTeamsMeeting(MOCK_MICROSOFT_CONNECTION, {
      title: 'Personal Meeting',
      startTime: '2026-03-10T10:00:00Z',
      endTime: '2026-03-10T11:00:00Z',
    })

    expect(result.type).toBe('teams')
    expect(result.status).toBe('failed')
    expect(result.error).toContain('work or school account')
    expect(result.conferenceLink).toBeNull()
  })

  it('TC-MS-13: deleteEventFromMicrosoft — 404 is silent (idempotent)', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 404 }))

    await expect(
      deleteEventFromMicrosoft(MOCK_MICROSOFT_CONNECTION, 'nonexistent_id')
    ).resolves.toBeUndefined()
  })

  it('TC-MS-14: content_hash stable across calls', async () => {
    const deltaLink1 = 'https://graph.microsoft.com/delta?$deltatoken=tok1'
    const deltaLink2 = 'https://graph.microsoft.com/delta?$deltatoken=tok2'

    fetchMock
      .mockResolvedValueOnce(createMockResponse({ value: [MOCK_EVENT], '@odata.deltaLink': deltaLink1 }))
      .mockResolvedValueOnce(createMockResponse({ value: [MOCK_EVENT], '@odata.deltaLink': deltaLink2 }))

    const first = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    const second = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(first.events[0].contentHash).toBe(second.events[0].contentHash)
    expect(first.events[0].contentHash).toBeTruthy()
  })

  it('TC-MS-15: listCalendars — pagination follows @odata.nextLink', async () => {
    fetchMock
      .mockResolvedValueOnce(
        createMockResponse({
          value: [MOCK_CALENDAR],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/calendars?$skip=1',
        })
      )
      .mockResolvedValueOnce(
        createMockResponse({
          value: [MOCK_SECONDARY_CALENDAR],
        })
      )

    const result = await listCalendars(MOCK_MICROSOFT_CONNECTION)
    expect(result).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('TC-MS-16: HTML body content stripped to plain text', async () => {
    const htmlEvent = {
      ...MOCK_EVENT,
      id: 'AAMkAGI2EVT_HTML',
      body: { contentType: 'html', content: '<p>Meeting <b>notes</b> here</p>' },
    }

    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        value: [htmlEvent],
        '@odata.deltaLink': 'https://graph.microsoft.com/delta?$deltatoken=html',
      })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].description).toBe('Meeting notes here')
    expect(result.events[0].description).not.toContain('<')
  })

  it('TC-MS-16b: blank subject falls back to bodyPreview for title', async () => {
    const holidayWithBlankSubject = {
      ...MOCK_EVENT,
      id: 'AAMkAGI2EVT_HOLIDAY',
      subject: '   ',
      bodyPreview: "St. Patrick's Day",
    }

    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        value: [holidayWithBlankSubject],
      })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].title).toBe("St. Patrick's Day")
  })

  it('TC-MS-17: listEvents — secondary calendars use scoped calendarView delta path', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        value: [MOCK_EVENT],
      })
    )

    const result = await listEvents(
      MOCK_MICROSOFT_CONNECTION,
      SECONDARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    const fetchedUrl = fetchMock.mock.calls[0][0] as string
    expect(fetchedUrl).toContain(`/me/calendars/${encodeURIComponent(MOCK_SECONDARY_CALENDAR.id)}/calendarView`)
    expect(fetchedUrl).not.toContain('/delta')
  })

  it('TC-MS-18: listEvents — collects per-calendar errors when another calendar succeeds', async () => {
    // graphFetch now retries a transient (429/5xx) failure up to 3 attempts
    // (see TC-MS-19/20 below) — a calendar that persistently 500s consumes
    // 3 mock responses, not 1, before it's finally recorded as failed.
    fetchMock
      .mockResolvedValueOnce(createMockResponse({}, { status: 500 }))
      .mockResolvedValueOnce(
        createMockResponse({
          value: [MOCK_EVENT],
          '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/calendars/AAMkAGI2TGuLBBB=/calendarView/delta?$deltatoken=ok',
        })
      )
      .mockResolvedValueOnce(createMockResponse({}, { status: 500 }))
      .mockResolvedValueOnce(createMockResponse({}, { status: 500 }))

    vi.useFakeTimers()
    try {
      const resultPromise = listEvents(
        MOCK_MICROSOFT_CONNECTION,
        [
          ...PRIMARY_CALENDAR_TARGET,
          ...SECONDARY_CALENDAR_TARGET,
        ],
        { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
        {}
      )
      // Two retries' worth of backoff delay for the persistently-failing calendar.
      await vi.advanceTimersByTimeAsync(1000)
      await vi.advanceTimersByTimeAsync(2000)
      const result = await resultPromise

      expect(result.events).toHaveLength(1)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0]).toContain('calendar')
      expect(result.errors[0]).toContain('MICROSOFT_API_ERROR:500')
      expect(result.syncCursors[MOCK_SECONDARY_CALENDAR.id]).toContain('deltatoken=ok')
      expect(fetchMock).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('TC-MS-19: listEvents — recovers from a transient 429 without failing the calendar', async () => {
    fetchMock
      .mockResolvedValueOnce(createMockResponse({}, { status: 429 }))
      .mockResolvedValueOnce(createMockResponse({ value: [MOCK_EVENT] }))

    vi.useFakeTimers()
    try {
      const resultPromise = listEvents(
        MOCK_MICROSOFT_CONNECTION,
        PRIMARY_CALENDAR_TARGET,
        { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
        {}
      )
      await vi.advanceTimersByTimeAsync(1000)
      const result = await resultPromise

      expect(result.errors).toHaveLength(0)
      expect(result.events).toHaveLength(1)
      expect(fetchMock).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('TC-MS-20: listEvents — does not retry a 401 (requires reconnecting, not backoff)', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 401 }))

    await expect(listEvents(
      MOCK_MICROSOFT_CONNECTION,
      PRIMARY_CALENDAR_TARGET,
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )).rejects.toThrow('MICROSOFT_AUTH_EXPIRED')

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
