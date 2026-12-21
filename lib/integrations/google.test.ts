import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  listCalendars,
  listEvents,
  ensureFreshToken,
  GoogleAvailabilityClient,
  queryGoogleFreeBusy,
  writeEventToGoogle,
  deleteEventFromGoogle,
  type GoogleConnection,
} from './google'

const MOCK_GOOGLE_CONNECTION: GoogleConnection = {
  id: 'gconn-1',
  userId: 'user-1',
  accessToken: 'ya29.token',
  refreshToken: '1//refresh',
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  syncCursor: null,
}

const MOCK_CALENDAR = {
  id: 'primary',
  summary: 'Ethan Calendar',
  backgroundColor: '#1A73E8',
  primary: true,
  accessRole: 'owner',
}

const MOCK_SECONDARY_CALENDAR = {
  id: 'abc123@group.calendar.google.com',
  summary: 'Work Calendar',
  backgroundColor: '#039BE5',
  primary: false,
  accessRole: 'reader',
}

const MOCK_EVENT = {
  id: 'evt_001',
  summary: 'CS Lecture',
  status: 'confirmed',
  start: { dateTime: '2026-03-02T14:00:00Z', timeZone: 'America/New_York' },
  end: { dateTime: '2026-03-02T15:30:00Z', timeZone: 'America/New_York' },
  description: 'Bring laptops',
  location: 'Room 301',
  htmlLink: 'https://calendar.google.com/event?eid=abc',
}

const MOCK_CANCELLED_EVENT = {
  id: 'evt_002',
  status: 'cancelled',
  start: { dateTime: '2026-03-03T10:00:00Z' },
  end: { dateTime: '2026-03-03T11:00:00Z' },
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
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('google.ts', () => {
  it('AST-038 follows live calendar pages beyond the sync worker limit', async () => {
    for (let page = 0; page < 20; page++) {
      fetchMock.mockResolvedValueOnce(createMockResponse({ items: [], nextPageToken: String(page + 1) }))
    }
    fetchMock.mockResolvedValueOnce(createMockResponse({ items: [MOCK_EVENT] }))
    const result = await listEvents(MOCK_GOOGLE_CONNECTION, ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') }, {}, true)
    expect(result.events).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(21)
  })

  it('TC-GC-01: listCalendars — primary calendar flagged', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ items: [MOCK_CALENDAR, MOCK_SECONDARY_CALENDAR] })
    )

    const result = await listCalendars(MOCK_GOOGLE_CONNECTION)
    expect(result).toHaveLength(2)
    const primary = result.find((c) => c.isPrimary)
    expect(primary?.externalId).toBe('primary')
    expect(primary?.name).toBe('Ethan Calendar')
    expect(primary?.color).toBe('#1A73E8')

    const secondary = result.find((c) => !c.isPrimary)
    expect(secondary?.isReadOnly).toBe(true)
  })

  it('TC-GC-02: listCalendars — 401 throws GOOGLE_AUTH_EXPIRED', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 401 }))
    await expect(listCalendars(MOCK_GOOGLE_CONNECTION)).rejects.toThrow('GOOGLE_AUTH_EXPIRED')
  })

  it('TC-GC-03: listEvents — full sync path', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [{ ...MOCK_EVENT, attendees: [{ email: 'guest@example.org', responseStatus: 'tentative' }] }],
        nextSyncToken: 'tok_abc',
      })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].title).toBe('CS Lecture')
    expect(result.events[0].provider).toBe('google')
    expect(result.events[0].sourceMetadata.attendees).toEqual([{ email: 'guest@example.org', status: 'tentative' }])
    expect(result.events[0].location).toBe('Room 301')
    expect(result.syncCursors['primary']).toBe('tok_abc')
  })

  it('TC-GC-03b: listEvents — normalizes dateTime without offset using timeZone', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [
          {
            ...MOCK_EVENT,
            id: 'evt_002',
            summary: 'Test Event',
            start: { dateTime: '2026-03-06T19:30:00', timeZone: 'America/New_York' },
            end: { dateTime: '2026-03-06T20:30:00', timeZone: 'America/New_York' },
          },
        ],
        nextSyncToken: 'tok_local_time',
      })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].title).toBe('Test Event')
    expect(result.events[0].startTime).toBe('2026-03-07T00:30:00.000Z')
    expect(result.events[0].endTime).toBe('2026-03-07T01:30:00.000Z')
  })

  it('TC-GC-04: listEvents — delta sync path', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [MOCK_EVENT],
        nextSyncToken: 'tok_def',
      })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      { primary: 'tok_abc' }
    )

    expect(result.events).toHaveLength(1)
    expect(result.syncCursors['primary']).toBe('tok_def')

    const fetchedUrl = fetchMock.mock.calls[0][0] as string
    expect(fetchedUrl).toContain('syncToken=tok_abc')
    expect(fetchedUrl).not.toContain('timeMin')
  })

  it('TC-GC-05: listEvents — 410 fallback to full sync', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 410 }))
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [MOCK_EVENT],
        nextSyncToken: 'tok_new',
      })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      { primary: 'tok_stale' }
    )

    expect(result.events).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    const firstUrl = fetchMock.mock.calls[0][0] as string
    expect(firstUrl).toContain('syncToken=tok_stale')

    const secondUrl = fetchMock.mock.calls[1][0] as string
    expect(secondUrl).toContain('timeMin')
    expect(secondUrl).not.toContain('syncToken')
  })

  it('TC-GC-05b: listEvents — one calendar 410 fallback does not corrupt sibling calendar cursors', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input)

      if (url.includes('/calendars/primary/events') && url.includes('syncToken=tok_primary_stale')) {
        return createMockResponse({}, { status: 410 })
      }

      if (url.includes('/calendars/primary/events') && url.includes('timeMin=')) {
        return createMockResponse({
          items: [
            {
              ...MOCK_EVENT,
              id: 'evt_primary_fallback',
              summary: 'Primary fallback event',
            },
          ],
          nextSyncToken: 'tok_primary_new',
        })
      }

      if (url.includes('/calendars/abc123%40group.calendar.google.com/events') && url.includes('syncToken=tok_secondary_live')) {
        return createMockResponse({
          items: [
            {
              ...MOCK_EVENT,
              id: 'evt_secondary_delta',
              summary: 'Secondary delta event',
            },
          ],
          nextSyncToken: 'tok_secondary_new',
        })
      }

      throw new Error(`Unexpected URL in test: ${url}`)
    })

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary', 'abc123@group.calendar.google.com'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {
        primary: 'tok_primary_stale',
        'abc123@group.calendar.google.com': 'tok_secondary_live',
      }
    )

    expect(result.events).toHaveLength(2)
    expect(result.syncCursors.primary).toBe('tok_primary_new')
    expect(result.syncCursors['abc123@group.calendar.google.com']).toBe('tok_secondary_new')

    const allUrls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(allUrls.some((url) => url.includes('/calendars/primary/events') && url.includes('syncToken=tok_primary_stale'))).toBe(true)
    expect(allUrls.some((url) => url.includes('/calendars/primary/events') && url.includes('timeMin='))).toBe(true)
    expect(allUrls.some((url) => url.includes('/calendars/abc123%40group.calendar.google.com/events') && url.includes('syncToken=tok_secondary_live'))).toBe(true)
  })

  it('TC-GC-13: listEvents — delta pagination keeps incremental mode on next page', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [MOCK_EVENT],
        nextPageToken: 'page_2',
      })
    )
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [],
        nextSyncToken: 'tok_after_pages',
      })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      { primary: 'tok_abc' }
    )

    expect(result.events).toHaveLength(1)
    expect(result.syncCursors.primary).toBe('tok_after_pages')

    const firstUrl = fetchMock.mock.calls[0][0] as string
    expect(firstUrl).toContain('syncToken=tok_abc')
    expect(firstUrl).not.toContain('timeMin')

    const secondUrl = fetchMock.mock.calls[1][0] as string
    expect(secondUrl).toContain('pageToken=page_2')
    expect(secondUrl).not.toContain('timeMin')
    expect(secondUrl).not.toContain('timeMax')
    expect(secondUrl).not.toContain('orderBy')
  })

  it('TC-GC-14: listEvents — delta pagination 410 falls back to a clean full-sync first page', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [MOCK_EVENT],
        nextPageToken: 'page_2',
      })
    )
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 410 }))
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [MOCK_EVENT],
        nextSyncToken: 'tok_recovered',
      })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      { primary: 'tok_stale' }
    )

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(result.events).toHaveLength(2)
    expect(result.syncCursors.primary).toBe('tok_recovered')

    const secondUrl = fetchMock.mock.calls[1][0] as string
    expect(secondUrl).toContain('pageToken=page_2')
    expect(secondUrl).not.toContain('syncToken')

    const thirdUrl = fetchMock.mock.calls[2][0] as string
    expect(thirdUrl).toContain('timeMin')
    expect(thirdUrl).toContain('timeMax')
    expect(thirdUrl).not.toContain('syncToken')
    expect(thirdUrl).not.toContain('pageToken')
  })

  it('TC-GC-15: listEvents — clears stale sync cursor when 410 fallback returns no nextSyncToken', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 410 }))
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [MOCK_EVENT],
      })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      { primary: 'tok_stale' }
    )

    expect(result.events).toHaveLength(1)
    expect(result.syncCursors.primary).toBeUndefined()
  })

  it('TC-GC-16: listEvents — delta 410 fallback bubbles full-sync API errors', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input)

      if (url.includes('/calendars/primary/events') && url.includes('syncToken=tok_stale')) {
        return createMockResponse({}, { status: 410 })
      }

      if (url.includes('/calendars/primary/events') && url.includes('timeMin=')) {
        return createMockResponse({}, { status: 500 })
      }

      throw new Error(`Unexpected URL in test: ${url}`)
    })

    await expect(
      listEvents(
        MOCK_GOOGLE_CONNECTION,
        ['primary'],
        { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
        { primary: 'tok_stale' }
      )
    ).rejects.toThrow('GOOGLE_API_ERROR:500')

    const allUrls = fetchMock.mock.calls.map((call) => String(call[0]))
    const staleCursorCalls = allUrls.filter((url) => url.includes('syncToken=tok_stale'))
    const fallbackCalls = allUrls.filter((url) => url.includes('timeMin='))

    expect(staleCursorCalls.length).toBe(1)
    expect(fallbackCalls.length).toBe(3)
  }, 12000)

  it('TC-GC-17: listEvents — delta pagination non-410 API errors bubble without full-sync fallback', async () => {
    fetchMock.mockImplementation(async (input) => {
      const url = String(input)

      if (url.includes('/calendars/primary/events') && !url.includes('pageToken=')) {
        return createMockResponse({
          items: [MOCK_EVENT],
          nextPageToken: 'page_2',
        })
      }

      if (url.includes('/calendars/primary/events') && url.includes('pageToken=page_2')) {
        return createMockResponse({}, { status: 500 })
      }

      throw new Error(`Unexpected URL in test: ${url}`)
    })

    await expect(
      listEvents(
        MOCK_GOOGLE_CONNECTION,
        ['primary'],
        { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
        { primary: 'tok_abc' }
      )
    ).rejects.toThrow('GOOGLE_API_ERROR:500')

    const allUrls = fetchMock.mock.calls.map((call) => String(call[0]))
    const pageTwoCalls = allUrls.filter((url) => url.includes('pageToken=page_2'))
    expect(pageTwoCalls.length).toBe(3)
    expect(allUrls.some((url) => url.includes('timeMin'))).toBe(false)
  }, 12000)

  it('TC-GC-06: Cancelled events captured separately', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({
        items: [MOCK_EVENT, MOCK_CANCELLED_EVENT],
        nextSyncToken: 'tok_after_cancel',
      })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].externalEventId).toBe('evt_001')
    expect(result.cancelledByCalendar['primary']).toContain('evt_002')
  })

  it('TC-GC-18: FreeBusy isolates an item error and verifies that calendar through Events', async () => {
    const importedCalendarId = 'private-import-id@import.calendar.google.com'
    fetchMock
      .mockResolvedValueOnce(createMockResponse({
        calendars: {
          primary: {
            busy: [{ start: '2026-07-22T14:00:00Z', end: '2026-07-22T15:00:00Z' }],
          },
          [importedCalendarId]: {
            errors: [{ domain: 'global', reason: 'notFound' }],
          },
        },
      }))
      .mockResolvedValueOnce(createMockResponse({
        timeZone: 'America/Jamaica',
        items: [
          {
            id: 'opaque',
            status: 'confirmed',
            start: { dateTime: '2026-07-22T16:00:00Z' },
            end: { dateTime: '2026-07-22T17:00:00Z' },
          },
          {
            id: 'transparent',
            status: 'confirmed',
            transparency: 'transparent',
            start: { dateTime: '2026-07-22T18:00:00Z' },
            end: { dateTime: '2026-07-22T19:00:00Z' },
          },
          {
            id: 'cancelled',
            status: 'cancelled',
            start: { dateTime: '2026-07-22T20:00:00Z' },
            end: { dateTime: '2026-07-22T21:00:00Z' },
          },
          {
            id: 'all-day',
            status: 'confirmed',
            start: { date: '2026-07-23' },
            end: { date: '2026-07-24' },
          },
        ],
      }))

    const result = await queryGoogleFreeBusy(
      MOCK_GOOGLE_CONNECTION,
      ['primary', importedCalendarId],
      { start: new Date('2026-07-22T00:00:00Z'), end: new Date('2026-07-25T00:00:00Z') },
    )

    expect(result).toEqual([
      { calendarId: 'primary', start: '2026-07-22T14:00:00Z', end: '2026-07-22T15:00:00Z' },
      { calendarId: importedCalendarId, start: '2026-07-22T16:00:00Z', end: '2026-07-22T17:00:00Z' },
      { calendarId: importedCalendarId, start: '2026-07-23T05:00:00.000Z', end: '2026-07-24T05:00:00.000Z' },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const fallbackUrl = String(fetchMock.mock.calls[1][0])
    expect(fallbackUrl).toContain(`/calendars/${encodeURIComponent(importedCalendarId)}/events?`)
    expect(fallbackUrl).toContain('singleEvents=true')
    expect(fallbackUrl).toContain('timeMin=2026-07-22T00%3A00%3A00.000Z')
    expect(fallbackUrl).not.toContain(importedCalendarId)
  })

  it('TC-GC-19: FreeBusy treats a missing calendar result like an item error and uses the live fallback', async () => {
    fetchMock
      .mockResolvedValueOnce(createMockResponse({ calendars: {} }))
      .mockResolvedValueOnce(createMockResponse({ timeZone: 'UTC', items: [] }))

    await expect(queryGoogleFreeBusy(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-07-22T00:00:00Z'), end: new Date('2026-07-23T00:00:00Z') },
    )).resolves.toEqual([])
  })

  it('TC-GC-20: FreeBusy fails closed with a calendar-ID-free error when the live fallback also fails', async () => {
    const importedCalendarId = 'private-import-id@import.calendar.google.com'
    fetchMock
      .mockResolvedValueOnce(createMockResponse({
        calendars: {
          [importedCalendarId]: { errors: [{ reason: 'notFound' }] },
        },
      }))
      .mockResolvedValueOnce(createMockResponse({}, { status: 404 }))
      .mockResolvedValueOnce(createMockResponse({
        items: [{ id: importedCalendarId }],
      }))

    let error: unknown
    try {
      await queryGoogleFreeBusy(
        MOCK_GOOGLE_CONNECTION,
        [importedCalendarId],
        { start: new Date('2026-07-22T00:00:00Z'), end: new Date('2026-07-23T00:00:00Z') },
      )
    } catch (caught) {
      error = caught
    }

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe('GOOGLE_AVAILABILITY_CALENDARS_UNVERIFIED:1')
    expect((error as Error).message).not.toContain(importedCalendarId)
  })

  it('TC-GC-21: FreeBusy fallback preserves a connection-wide expired-auth failure', async () => {
    fetchMock
      .mockResolvedValueOnce(createMockResponse({
        calendars: { primary: { errors: [{ reason: 'notFound' }] } },
      }))
      .mockResolvedValueOnce(createMockResponse({}, { status: 401 }))

    await expect(queryGoogleFreeBusy(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-07-22T00:00:00Z'), end: new Date('2026-07-23T00:00:00Z') },
    )).rejects.toThrow('GOOGLE_AUTH_EXPIRED')
  })

  it('TC-GC-22: FreeBusy retires a calendar only after Google confirms it is no longer listed', async () => {
    const retiredCalendarId = 'retired-import@import.calendar.google.com'
    fetchMock
      .mockResolvedValueOnce(createMockResponse({
        calendars: {
          primary: { busy: [] },
          [retiredCalendarId]: { errors: [{ reason: 'notFound' }] },
        },
      }))
      .mockResolvedValueOnce(createMockResponse({}, { status: 404 }))
      .mockResolvedValueOnce(createMockResponse({
        items: [{ id: 'primary' }],
      }))

    const result = await new GoogleAvailabilityClient().queryDetailed(
      MOCK_GOOGLE_CONNECTION,
      ['primary', retiredCalendarId],
      { start: new Date('2026-07-22T00:00:00Z'), end: new Date('2026-07-23T00:00:00Z') },
    )

    expect(result).toEqual({ busy: [], retiredCalendarIds: [retiredCalendarId] })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(String(fetchMock.mock.calls[2][0])).toContain('/users/me/calendarList?')
  })

  it('TC-GC-23: FreeBusy does not treat a malformed busy interval as verified', async () => {
    fetchMock
      .mockResolvedValueOnce(createMockResponse({
        calendars: {
          primary: {
            busy: [{ start: 'not-a-date', end: '2026-07-22T15:00:00Z' }],
          },
        },
      }))
      .mockResolvedValueOnce(createMockResponse({
        timeZone: 'UTC',
        items: [{
          status: 'confirmed',
          start: { dateTime: '2026-07-22T14:00:00Z' },
          end: { dateTime: '2026-07-22T15:00:00Z' },
        }],
      }))

    await expect(queryGoogleFreeBusy(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-07-22T00:00:00Z'), end: new Date('2026-07-23T00:00:00Z') },
    )).resolves.toEqual([
      { calendarId: 'primary', start: '2026-07-22T14:00:00Z', end: '2026-07-22T15:00:00Z' },
    ])
  })

  it('TC-GC-07: All-day event transform', async () => {
    const allDayEvent = {
      id: 'evt_allday',
      summary: 'Holiday',
      status: 'confirmed',
      start: { date: '2026-03-05' },
      end: { date: '2026-03-06' },
    }

    fetchMock.mockResolvedValueOnce(
      createMockResponse({ items: [allDayEvent], nextSyncToken: 'tok_x' })
    )

    const result = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(result.events).toHaveLength(1)
    expect(result.events[0].allDay).toBe(true)
    expect(result.events[0].startTime).toContain('2026-03-05')
    expect(result.events[0].endTime).toContain('2026-03-06')
  })

  it('TC-GC-08: ensureFreshToken — skips refresh when fresh', async () => {
    const freshConnection: GoogleConnection = {
      ...MOCK_GOOGLE_CONNECTION,
      tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }

    const mockSupabase = {} as Parameters<typeof ensureFreshToken>[0]
    const result = await ensureFreshToken(mockSupabase, freshConnection)

    expect(result).toBe(freshConnection)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('TC-GC-09: ensureFreshToken — refreshes when close to expiry', async () => {
    const expiringConnection: GoogleConnection = {
      ...MOCK_GOOGLE_CONNECTION,
      tokenExpiresAt: new Date(Date.now() + 3 * 60 * 1000).toISOString(),
    }

    fetchMock.mockResolvedValueOnce(
      createMockResponse({ access_token: 'new_tok', expires_in: 3600 })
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

    expect(result.accessToken).toBe('new_tok')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const fetchedUrl = fetchMock.mock.calls[0][0] as string
    expect(fetchedUrl).toBe('https://oauth2.googleapis.com/token')
  })

  it('TC-GC-10: writeEventToGoogle — returns googleEventId', async () => {
    fetchMock.mockResolvedValueOnce(
      createMockResponse({ id: 'new_gev_id', htmlLink: 'https://calendar.google.com/event?eid=xyz' })
    )

    const result = await writeEventToGoogle(MOCK_GOOGLE_CONNECTION, 'primary', {
      title: 'Test Event',
      startTime: '2026-03-10T10:00:00Z',
      endTime: '2026-03-10T11:00:00Z',
    })

    expect(result.googleEventId).toBe('new_gev_id')
    expect(result.htmlLink).toBe('https://calendar.google.com/event?eid=xyz')
    expect(result.calendarId).toBe('primary')
  })

  it('TC-GC-11: deleteEventFromGoogle — 404 is silent', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 404 }))

    await expect(
      deleteEventFromGoogle(MOCK_GOOGLE_CONNECTION, 'primary', 'nonexistent_id')
    ).resolves.toBeUndefined()
  })

  it('TC-GC-12: content_hash stable across calls', async () => {
    fetchMock
      .mockResolvedValueOnce(createMockResponse({ items: [MOCK_EVENT], nextSyncToken: 'tok1' }))
      .mockResolvedValueOnce(createMockResponse({ items: [MOCK_EVENT], nextSyncToken: 'tok2' }))

    const first = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    const second = await listEvents(
      MOCK_GOOGLE_CONNECTION,
      ['primary'],
      { start: new Date('2026-03-01'), end: new Date('2026-03-31') },
      {}
    )

    expect(first.events[0].contentHash).toBe(second.events[0].contentHash)
    expect(first.events[0].contentHash).toBeTruthy()
  })
})
