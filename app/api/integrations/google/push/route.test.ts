import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  createClientMock,
  getGoogleConnectionMock,
  ensureFreshTokenMock,
  writeEventToGoogleMock,
} = vi.hoisted(() => ({
  createClientMock: vi.fn(),
  getGoogleConnectionMock: vi.fn(),
  ensureFreshTokenMock: vi.fn(),
  writeEventToGoogleMock: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: createClientMock,
}))

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: getGoogleConnectionMock,
  ensureFreshToken: ensureFreshTokenMock,
  writeEventToGoogle: writeEventToGoogleMock,
}))

import { POST } from './route'

function makeUserEventsChain(rows: any[] | null) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    in: vi.fn(async () => ({ data: rows, error: null })),
  }
  return chain
}

function makeEventLinksChain(rows: any[] | null) {
  const chain: any = {
    select: vi.fn(() => chain),
    in: vi.fn(() => chain),
    eq: vi.fn(async () => ({ data: rows, error: null })),
    upsert: vi.fn(async () => ({ error: null })),
  }
  return chain
}

function makeExternalEventsChain(rows: any[] | null) {
  const selectChain: any = {
    in: vi.fn(() => selectChain),
    eq: vi.fn(async () => ({ data: rows, error: null })),
  }

  const upsertSelectChain: any = {
    single: vi.fn(async () => ({ data: { id: 'ext-google-1' }, error: null })),
  }

  const upsertChain: any = {
    select: vi.fn(() => upsertSelectChain),
  }

  const chain: any = {
    select: vi.fn(() => selectChain),
    upsert: vi.fn(() => upsertChain),
  }

  return chain
}

describe('POST /api/integrations/google/push', () => {
  beforeEach(() => {
    vi.clearAllMocks()

    getGoogleConnectionMock.mockResolvedValue({
      id: 'conn-1',
      userId: 'user-1',
      accessToken: 'tok',
      refreshToken: 'refresh',
      tokenExpiresAt: null,
      syncCursor: null,
    })
    ensureFreshTokenMock.mockImplementation(async (_supabase, conn) => conn)
    writeEventToGoogleMock.mockResolvedValue({
      googleEventId: 'gev-1',
      htmlLink: 'https://calendar.google.com/event?eid=1',
      calendarId: 'primary',
    })
  })

  it('skips non-confirmed events and does not write to Google', async () => {
    const eventsChain = makeUserEventsChain([
      {
        id: 'evt-1',
        title: 'Draft Block',
        description: null,
        start_time: '2026-03-05T14:00:00Z',
        end_time: '2026-03-05T15:00:00Z',
        all_day: false,
        status: 'tentative',
      },
    ])

    const linksChain = makeEventLinksChain([])
    const externalEventsChain = makeExternalEventsChain([])

    const supabaseMock = {
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null }),
      },
      from: vi.fn((table: string) => {
        if (table === 'user_events') return eventsChain
        if (table === 'event_links') return linksChain
        if (table === 'external_events') return externalEventsChain
        return { upsert: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), single: vi.fn() }
      }),
    }

    createClientMock.mockResolvedValue(supabaseMock)

    const request = new Request('http://localhost/api/integrations/google/push', {
      method: 'POST',
      body: JSON.stringify({ eventIds: ['evt-1'] }),
      headers: { 'Content-Type': 'application/json' },
    })

    const res = await POST(request)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(writeEventToGoogleMock).not.toHaveBeenCalled()
    expect(body.pushed).toBe(0)
    expect(body.skipped).toBe(1)
    expect(body.results[0]).toEqual(
      expect.objectContaining({
        eventId: 'evt-1',
        success: true,
        error: 'Skipped: only confirmed events can be mirrored',
      })
    )
  })

  it('does not treat non-google mirror links as already exported', async () => {
    const eventsChain = makeUserEventsChain([
      {
        id: 'evt-2',
        title: 'Confirmed Block',
        description: 'Ready to mirror',
        location: null,
        start_time: '2026-03-05T16:00:00Z',
        end_time: '2026-03-05T17:00:00Z',
        all_day: false,
        status: 'confirmed',
      },
    ])

    const linksChain = makeEventLinksChain([{ user_event_id: 'evt-2', external_event_id: 'ext-ms-1' }])
    const externalEventsChain = makeExternalEventsChain([])

    const supabaseMock = {
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null }),
      },
      from: vi.fn((table: string) => {
        if (table === 'user_events') return eventsChain
        if (table === 'event_links') return linksChain
        if (table === 'external_events') return externalEventsChain
        return { upsert: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), single: vi.fn(async () => ({ data: { id: 'ext-google-1' } })) }
      }),
    }

    createClientMock.mockResolvedValue(supabaseMock)

    const request = new Request('http://localhost/api/integrations/google/push', {
      method: 'POST',
      body: JSON.stringify({ eventIds: ['evt-2'] }),
      headers: { 'Content-Type': 'application/json' },
    })

    const res = await POST(request)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(writeEventToGoogleMock).toHaveBeenCalledTimes(1)
    expect(externalEventsChain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-1' }),
      { onConflict: 'user_id,provider,external_calendar_id,external_event_id' },
    )
    expect(body.pushed).toBe(1)
    expect(body.failed).toBe(0)
    expect(body.results[0].eventId).toBe('evt-2')
    expect(body.results[0].googleEventId).toBe('gev-1')
  })
})
