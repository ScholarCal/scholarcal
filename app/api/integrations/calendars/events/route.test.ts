import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  authenticateRequestMock,
  getGoogleConnectionMock,
  ensureFreshGoogleTokenMock,
  writeEventToGoogleMock,
  getMicrosoftConnectionMock,
  ensureFreshMicrosoftTokenMock,
  writeEventToMicrosoftMock,
} = vi.hoisted(() => ({
  authenticateRequestMock: vi.fn(),
  getGoogleConnectionMock: vi.fn(),
  ensureFreshGoogleTokenMock: vi.fn(),
  writeEventToGoogleMock: vi.fn(),
  getMicrosoftConnectionMock: vi.fn(),
  ensureFreshMicrosoftTokenMock: vi.fn(),
  writeEventToMicrosoftMock: vi.fn(),
}))

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: authenticateRequestMock,
}))

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: getGoogleConnectionMock,
  ensureFreshToken: ensureFreshGoogleTokenMock,
  writeEventToGoogle: writeEventToGoogleMock,
}))

vi.mock('@/lib/integrations/microsoft', () => ({
  getMicrosoftConnection: getMicrosoftConnectionMock,
  ensureFreshToken: ensureFreshMicrosoftTokenMock,
  writeEventToMicrosoft: writeEventToMicrosoftMock,
}))

import { POST } from './route'

const CALENDAR_ID = '123e4567-e89b-42d3-a456-426614174000'

function externalCalendarChain(calendar: Record<string, unknown> | null) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: vi.fn(async () => ({ data: calendar, error: null })),
  }
  return chain
}

function externalEventsChain() {
  const single = vi.fn(async () => ({ data: { id: 'cached-event-1' }, error: null }))
  const select = vi.fn(() => ({ single }))
  return { upsert: vi.fn(() => ({ select })) }
}

function failingExternalEventsChain() {
  const single = vi.fn(async () => ({ data: null, error: { message: 'database unavailable' } }))
  const select = vi.fn(() => ({ single }))
  return { upsert: vi.fn(() => ({ select })) }
}

function request(body: Record<string, unknown>) {
  return new Request('http://localhost/api/integrations/calendars/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer extension-token',
    },
    body: JSON.stringify({
      calendar_id: CALENDAR_ID,
      title: 'Study biology',
      start_time: '2026-07-14T18:00:00.000Z',
      end_time: '2026-07-14T19:00:00.000Z',
      ...body,
    }),
  })
}

describe('POST /api/integrations/calendars/events', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const connection = { id: 'connection-1', accessToken: 'token' }
    getGoogleConnectionMock.mockResolvedValue(connection)
    ensureFreshGoogleTokenMock.mockResolvedValue(connection)
    writeEventToGoogleMock.mockResolvedValue({
      googleEventId: 'google-event-1',
      htmlLink: 'https://calendar.google.com/event/1',
    })
    const microsoftConnection = { id: 'connection-ms', accessToken: 'token-ms' }
    getMicrosoftConnectionMock.mockResolvedValue(microsoftConnection)
    ensureFreshMicrosoftTokenMock.mockResolvedValue(microsoftConnection)
    writeEventToMicrosoftMock.mockResolvedValue({
      microsoftEventId: 'microsoft-event-1',
      webLink: 'https://outlook.office.com/calendar/item/1',
    })
  })

  it('creates on the selected writable Google calendar and caches the event', async () => {
    const calendars = externalCalendarChain({
      id: CALENDAR_ID,
      connection_id: 'connection-1',
      external_id: 'school@example.com',
      name: 'School',
      is_read_only: false,
      sync_enabled: true,
      calendar_integrations: { provider: 'google', status: 'active' },
    })
    const externalEvents = externalEventsChain()
    const supabase = {
      from: vi.fn((table: string) => table === 'external_calendars' ? calendars : externalEvents),
    }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })

    const response = await POST(request({ description: 'Chapter 4' }))
    const body = await response.json()

    expect(response.status).toBe(201)
    expect(authenticateRequestMock).toHaveBeenCalledOnce()
    expect(writeEventToGoogleMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'connection-1' }),
      'school@example.com',
      expect.objectContaining({
        title: 'Study biology',
        description: 'Chapter 4',
      }),
    )
    expect(externalEvents.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'google',
        external_calendar_id: 'school@example.com',
        external_event_id: 'google-event-1',
      }),
      expect.objectContaining({ onConflict: 'user_id,provider,external_calendar_id,external_event_id' }),
    )
    expect(body.event).toEqual(expect.objectContaining({ provider: 'google', calendarName: 'School' }))
  })

  it('rejects a read-only target before calling a provider writer', async () => {
    const calendars = externalCalendarChain({
      id: CALENDAR_ID,
      connection_id: 'connection-1',
      external_id: 'holidays',
      name: 'Holidays',
      is_read_only: true,
      sync_enabled: true,
      calendar_integrations: { provider: 'google', status: 'active' },
    })
    const supabase = { from: vi.fn(() => calendars) }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })

    const response = await POST(request({}))
    expect(response.status).toBe(403)
    expect(writeEventToGoogleMock).not.toHaveBeenCalled()
    expect(writeEventToMicrosoftMock).not.toHaveBeenCalled()
  })

  it('creates directly on the selected Microsoft calendar', async () => {
    const calendars = externalCalendarChain({
      id: CALENDAR_ID,
      connection_id: 'connection-ms',
      external_id: 'microsoft-calendar-id',
      name: 'University',
      is_read_only: false,
      sync_enabled: true,
      calendar_integrations: { provider: 'microsoft', status: 'active' },
    })
    const externalEvents = externalEventsChain()
    const supabase = {
      from: vi.fn((table: string) => table === 'external_calendars' ? calendars : externalEvents),
    }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })

    const response = await POST(request({ location: 'Library' }))
    expect(response.status).toBe(201)
    expect(writeEventToMicrosoftMock).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'connection-ms' }),
      'microsoft-calendar-id',
      expect.objectContaining({ location: 'Library' }),
    )
    expect(externalEvents.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'microsoft', external_event_id: 'microsoft-event-1' }),
      expect.any(Object),
    )
  })

  it('reports provider success when only the ScholarCal cache write fails', async () => {
    const calendars = externalCalendarChain({
      id: CALENDAR_ID,
      connection_id: 'connection-1',
      external_id: 'school@example.com',
      name: 'School',
      is_read_only: false,
      sync_enabled: true,
      calendar_integrations: { provider: 'google', status: 'active' },
    })
    const externalEvents = failingExternalEventsChain()
    const supabase = {
      from: vi.fn((table: string) => table === 'external_calendars' ? calendars : externalEvents),
    }
    authenticateRequestMock.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })

    const response = await POST(request({}))
    const body = await response.json()

    expect(response.status).toBe(201)
    expect(body).toEqual(expect.objectContaining({
      success: true,
      warning: expect.objectContaining({ code: 'PROVIDER_EVENT_CACHE_DEFERRED' }),
      event: expect.objectContaining({ externalEventId: 'google-event-1' }),
    }))
  })
})
