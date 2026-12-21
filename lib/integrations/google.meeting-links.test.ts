import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  extractMeetLink,
  updateEventOnGoogle,
  writeEventToGoogle,
  type GoogleConnection,
} from './google'

const CONNECTION: GoogleConnection = {
  id: 'gconn-1',
  userId: 'user-1',
  accessToken: 'ya29.token',
  refreshToken: '1//refresh',
  tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  syncCursor: null,
}

function createResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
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

describe('Google Meet link integration', () => {
  it('extractMeetLink parses successful Meet response', () => {
    const result = extractMeetLink({
      conferenceData: {
        conferenceId: 'abc-defg-hij',
        createRequest: {
          requestId: 'req_1',
          status: { statusCode: 'success' },
        },
        entryPoints: [
          { entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' },
        ],
      },
    })

    expect(result.type).toBe('meet')
    expect(result.status).toBe('success')
    expect(result.conferenceLink).toBe('https://meet.google.com/abc-defg-hij')
  })

  it('writeEventToGoogle(addMeet=true) appends conferenceDataVersion and returns meet conferencing', async () => {
    fetchMock.mockResolvedValueOnce(createResponse({
      id: 'gev-1',
      htmlLink: 'https://calendar.google.com/event?eid=abc',
      conferenceData: {
        conferenceId: 'abc-defg-hij',
        createRequest: {
          requestId: 'req_1',
          status: { statusCode: 'success' },
        },
        entryPoints: [
          { entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' },
        ],
      },
    }))

    const result = await writeEventToGoogle(CONNECTION, 'primary', {
      title: 'Team sync',
      startTime: '2026-03-02T14:00:00Z',
      endTime: '2026-03-02T15:00:00Z',
      addMeet: true,
    })

    const url = fetchMock.mock.calls[0][0] as string
    const init = fetchMock.mock.calls[0][1] as RequestInit
    const body = JSON.parse(String(init.body)) as Record<string, unknown>

    expect(url).toContain('conferenceDataVersion=1')
    expect(body.conferenceData).toBeTruthy()
    expect(result.conferencing.type).toBe('meet')
    expect(result.conferencing.status).toBe('success')
    expect(result.conferencing.conferenceLink).toBe('https://meet.google.com/abc-defg-hij')
  })

  it('writeEventToGoogle(addMeet=false) does not send conferenceData and returns type none', async () => {
    fetchMock.mockResolvedValueOnce(createResponse({
      id: 'gev-2',
      htmlLink: 'https://calendar.google.com/event?eid=def',
    }))

    const result = await writeEventToGoogle(CONNECTION, 'primary', {
      title: 'Study block',
      startTime: '2026-03-02T16:00:00Z',
      endTime: '2026-03-02T17:00:00Z',
      addMeet: false,
    })

    const url = fetchMock.mock.calls[0][0] as string
    const init = fetchMock.mock.calls[0][1] as RequestInit
    const body = JSON.parse(String(init.body)) as Record<string, unknown>

    expect(url).not.toContain('conferenceDataVersion=1')
    expect(body.conferenceData).toBeUndefined()
    expect(result.conferencing.type).toBe('none')
  })

  it('updateEventOnGoogle(addMeet=true) preserves event fields and attaches Meet data', async () => {
    fetchMock.mockResolvedValueOnce(createResponse({
      id: 'gev-existing',
      htmlLink: 'https://calendar.google.com/event?eid=existing',
      conferenceData: {
        conferenceId: 'new-meet-code',
        createRequest: {
          requestId: 'ignored-response-id',
          status: { statusCode: 'success' },
        },
        entryPoints: [
          { entryPointType: 'video', uri: 'https://meet.google.com/new-meet-code' },
        ],
      },
    }))

    const result = await updateEventOnGoogle(CONNECTION, 'team/calendar', 'gev-existing', {
      title: 'Updated team sync',
      description: 'Keep this agenda',
      location: 'Room 204',
      startTime: '2026-03-03T14:00:00Z',
      endTime: '2026-03-03T15:00:00Z',
      attendees: ['guest@example.com'],
      addMeet: true,
    })

    const url = fetchMock.mock.calls[0][0] as string
    const init = fetchMock.mock.calls[0][1] as RequestInit
    const body = JSON.parse(String(init.body)) as {
      summary?: string
      description?: string
      location?: string
      start?: { dateTime?: string }
      end?: { dateTime?: string }
      attendees?: Array<{ email?: string }>
      conferenceData?: { createRequest?: { requestId?: string; conferenceSolutionKey?: { type?: string } } }
    }

    expect(init.method).toBe('PATCH')
    expect(url).toContain('/calendars/team%2Fcalendar/events/gev-existing?conferenceDataVersion=1')
    expect(url).toContain('sendUpdates=all')
    expect(body).toMatchObject({
      summary: 'Updated team sync',
      description: 'Keep this agenda',
      location: 'Room 204',
      start: { dateTime: '2026-03-03T14:00:00Z' },
      end: { dateTime: '2026-03-03T15:00:00Z' },
      attendees: [{ email: 'guest@example.com' }],
      conferenceData: {
        createRequest: {
          conferenceSolutionKey: { type: 'hangoutsMeet' },
        },
      },
    })
    expect(body.conferenceData?.createRequest?.requestId).toMatch(/^sc[0-9a-f]{64}$/)
    expect(result.conferencing).toMatchObject({
      type: 'meet',
      status: 'success',
      conferenceLink: 'https://meet.google.com/new-meet-code',
    })
  })

  it('polls a pending Meet attachment and returns the completed conference', async () => {
    fetchMock
      .mockResolvedValueOnce(createResponse({
        id: 'gev-pending',
        htmlLink: 'https://calendar.google.com/event?eid=pending',
        conferenceData: {
          createRequest: {
            requestId: 'pending-request',
            status: { statusCode: 'pending' },
          },
        },
      }))
      .mockResolvedValueOnce(createResponse({
        id: 'gev-pending',
        conferenceData: {
          conferenceId: 'ready-code',
          createRequest: {
            requestId: 'pending-request',
            status: { statusCode: 'success' },
          },
          entryPoints: [
            { entryPointType: 'video', uri: 'https://meet.google.com/ready-code' },
          ],
        },
      }))

    const result = await updateEventOnGoogle(CONNECTION, 'primary', 'gev-pending', {
      title: 'Pending sync',
      startTime: '2026-03-03T14:00:00Z',
      endTime: '2026-03-03T15:00:00Z',
      addMeet: true,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'PATCH' })
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://www.googleapis.com/calendar/v3/calendars/primary/events/gev-pending?conferenceDataVersion=1',
    )
    expect(fetchMock.mock.calls[1][1]).not.toHaveProperty('method')
    expect(result.conferencing).toMatchObject({
      type: 'meet',
      status: 'success',
      conferenceLink: 'https://meet.google.com/ready-code',
    })
  })

  it('reuses the same Meet request ID when an existing-event update is retried', async () => {
    const success = {
      id: 'gev-retry',
      htmlLink: 'https://calendar.google.com/event?eid=retry',
      conferenceData: {
        conferenceId: 'stable-code',
        createRequest: { status: { statusCode: 'success' } },
        entryPoints: [
          { entryPointType: 'video', uri: 'https://meet.google.com/stable-code' },
        ],
      },
    }
    fetchMock
      .mockResolvedValueOnce(createResponse(success))
      .mockResolvedValueOnce(createResponse(success))

    const payload = {
      title: 'Retry-safe sync',
      startTime: '2026-03-03T14:00:00Z',
      endTime: '2026-03-03T15:00:00Z',
      addMeet: true,
    }
    await updateEventOnGoogle(CONNECTION, 'primary', 'gev-retry', payload)
    await updateEventOnGoogle(CONNECTION, 'primary', 'gev-retry', payload)

    const requestIds = fetchMock.mock.calls.map(([, init]) => {
      const body = JSON.parse(String((init as RequestInit).body)) as {
        conferenceData: { createRequest: { requestId: string } }
      }
      return body.conferenceData.createRequest.requestId
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.every(([, init]) => (init as RequestInit).method === 'PATCH')).toBe(true)
    expect(requestIds[0]).toBe(requestIds[1])
  })
})
