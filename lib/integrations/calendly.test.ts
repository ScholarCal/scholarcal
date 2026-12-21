import { describe, expect, it, vi } from 'vitest'
import {
  MAX_WINDOW_DAYS,
  exchangeCalendlyCode,
  ensureFreshToken,
  getCalendlyConnection,
  dedupeSpans,
  mapBusyTime,
  queryCalendlyFreeBusy,
  refreshCalendlyToken,
  splitIntoApiWindows,
} from './calendly'

const NOW = new Date('2026-08-03T12:00:00.000Z')
const CONN = { accessToken: 'tok', userUri: 'https://api.calendly.com/users/U1' }

const day = (n: number) => new Date(NOW.getTime() + n * 24 * 60 * 60 * 1000)

describe('Calendly OAuth requests', () => {
  it('exchanges authorization codes with a form-encoded token request', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        access_token: 'access',
        refresh_token: 'refresh',
        expires_in: 7200,
      }),
    })) as unknown as typeof fetch

    await exchangeCalendlyCode({
      code: 'authorization-code',
      clientId: 'client-id',
      clientSecret: 'client-secret',
      redirectUri: 'https://scholarcal.com/api/integrations/calendly/callback',
    }, fetchImpl)

    const options = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit
    expect(options.headers).toEqual(expect.objectContaining({
      'Content-Type': 'application/x-www-form-urlencoded',
    }))
    expect(options.body).toBeInstanceOf(URLSearchParams)
    const body = options.body as URLSearchParams
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('authorization-code')
    expect(body.get('client_id')).toBe('client-id')
  })
})

describe('splitIntoApiWindows', () => {
  it('returns a single window when the range already fits', () => {
    const w = splitIntoApiWindows(day(1), day(4), NOW)
    expect(w).toHaveLength(1)
    expect(w[0].start.toISOString()).toBe(day(1).toISOString())
    expect(w[0].end.toISOString()).toBe(day(4).toISOString())
  })

  it('chunks a 14-day horizon, since Calendly rejects ranges over 7 days', () => {
    const windows = splitIntoApiWindows(NOW, day(14), NOW)
    expect(windows.length).toBeGreaterThan(1)
    for (const w of windows) {
      const days = (w.end.getTime() - w.start.getTime()) / 86_400_000
      expect(days).toBeLessThanOrEqual(MAX_WINDOW_DAYS)
    }
  })

  it('produces contiguous windows with no gaps or overlaps', () => {
    const windows = splitIntoApiWindows(NOW, day(20), NOW)
    for (let i = 1; i < windows.length; i++) {
      expect(windows[i].start.getTime()).toBe(windows[i - 1].end.getTime())
    }
    expect(windows[windows.length - 1].end.getTime()).toBe(day(20).getTime())
  })

  it('clamps a start in the past, which Calendly would otherwise reject outright', () => {
    const windows = splitIntoApiWindows(day(-3), day(2), NOW)
    expect(windows[0].start.getTime()).toBeGreaterThan(NOW.getTime())
  })

  it('returns nothing when the whole range is in the past', () => {
    expect(splitIntoApiWindows(day(-10), day(-2), NOW)).toEqual([])
  })
})

describe('mapBusyTime', () => {
  it('marks Calendly bookings and external calendar blocks distinctly', () => {
    expect(
      mapBusyTime({
        type: 'calendly',
        start_time: '2026-08-04T14:00:00Z',
        end_time: '2026-08-04T15:00:00Z',
        event: { name: 'Intro call' },
      }),
    ).toMatchObject({ kind: 'calendly', title: 'Intro call' })

    expect(
      mapBusyTime({
        type: 'external',
        start_time: '2026-08-04T16:00:00Z',
        end_time: '2026-08-04T17:00:00Z',
      }),
    ).toMatchObject({ kind: 'external' })
  })

  it('drops malformed spans rather than emitting a zero-length block', () => {
    expect(mapBusyTime({ start_time: '2026-08-04T14:00:00Z' })).toBeNull()
    expect(mapBusyTime({ start_time: 'nonsense', end_time: 'also nonsense' })).toBeNull()
    expect(
      mapBusyTime({ start_time: '2026-08-04T15:00:00Z', end_time: '2026-08-04T14:00:00Z' }),
    ).toBeNull()
  })
})

describe('dedupeSpans', () => {
  it('collapses the duplicate an event straddling a chunk boundary produces', () => {
    const span = {
      calendarId: 'calendly',
      start: '2026-08-10T09:00:00.000Z',
      end: '2026-08-10T10:00:00.000Z',
      kind: 'calendly' as const,
    }
    expect(dedupeSpans([span, { ...span }])).toHaveLength(1)
  })

  it('sorts chronologically', () => {
    const mk = (s: string) => ({
      calendarId: 'calendly',
      start: s,
      end: s,
      kind: 'external' as const,
    })
    const out = dedupeSpans([mk('2026-08-12T00:00:00.000Z'), mk('2026-08-11T00:00:00.000Z')])
    expect(out[0].start).toBe('2026-08-11T00:00:00.000Z')
  })
})

describe('queryCalendlyFreeBusy', () => {
  function fetchStub(pages: unknown[]) {
    let i = 0
    return vi.fn(async () => ({
      ok: true,
      json: async () => pages[Math.min(i++, pages.length - 1)],
    })) as unknown as typeof fetch
  }

  it('issues one request per 7-day chunk and merges the results', async () => {
    const f = fetchStub([
      {
        collection: [
          { type: 'calendly', start_time: '2026-08-05T14:00:00Z', end_time: '2026-08-05T15:00:00Z' },
        ],
      },
      {
        collection: [
          { type: 'external', start_time: '2026-08-12T09:00:00Z', end_time: '2026-08-12T10:00:00Z' },
        ],
      },
    ])

    const spans = await queryCalendlyFreeBusy(CONN, { start: NOW, end: day(14) }, {
      now: NOW,
      fetchImpl: f,
    })

    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(2)
    expect(spans).toHaveLength(2)
    expect(spans[0].kind).toBe('calendly')
    expect(spans[1].kind).toBe('external')
  })

  it('sends the user URI and an ISO range on every call', async () => {
    const f = fetchStub([{ collection: [] }])
    await queryCalendlyFreeBusy(CONN, { start: NOW, end: day(3) }, { now: NOW, fetchImpl: f })

    const url = String((f as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0])
    expect(url).toContain('user=https%3A%2F%2Fapi.calendly.com%2Fusers%2FU1')
    expect(url).toContain('start_time=')
    expect(url).toContain('end_time=')
  })

  it('makes no request when the window is entirely in the past', async () => {
    const f = fetchStub([{ collection: [] }])
    const spans = await queryCalendlyFreeBusy(CONN, { start: day(-9), end: day(-1) }, {
      now: NOW,
      fetchImpl: f,
    })
    expect(spans).toEqual([])
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0)
  })

  it('surfaces API errors instead of silently reporting the user as free', async () => {
    const f = vi.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => 'token expired',
    })) as unknown as typeof fetch

    await expect(
      queryCalendlyFreeBusy(CONN, { start: NOW, end: day(2) }, { now: NOW, fetchImpl: f }),
    ).rejects.toThrow(/401/)
  })
})

describe('Calendly connection persistence', () => {
  function connectionQuery(data: unknown, error: unknown = null) {
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      in: vi.fn(() => chain),
      maybeSingle: vi.fn(async () => ({ data, error })),
    }
    return { from: vi.fn(() => chain) } as any
  }

  it('loads an active or expired connection with the persisted user URI', async () => {
    const supabase = connectionQuery({
      id: 'connection-1',
      access_token: 'access',
      refresh_token: 'refresh',
      token_expires_at: '2026-08-03T20:00:00.000Z',
      sync_cursor: 'https://api.calendly.com/users/U1',
    })

    await expect(getCalendlyConnection(supabase, 'user-1')).resolves.toEqual({
      id: 'connection-1',
      accessToken: 'access',
      refreshToken: 'refresh',
      tokenExpiresAt: '2026-08-03T20:00:00.000Z',
      userUri: 'https://api.calendly.com/users/U1',
    })
  })

  it('throws on a connection-query failure instead of reporting no connection', async () => {
    const supabase = connectionQuery(null, { message: 'database unavailable' })

    await expect(getCalendlyConnection(supabase, 'user-1')).rejects.toThrow(
      /database unavailable/,
    )
  })

  it('throws when a stored connection is incomplete instead of reporting the user as free', async () => {
    const supabase = connectionQuery({
      id: 'connection-1',
      access_token: 'access',
      refresh_token: 'refresh',
      token_expires_at: null,
      sync_cursor: null,
    })

    await expect(getCalendlyConnection(supabase, 'user-1')).rejects.toThrow(
      /incomplete/i,
    )
  })
})

describe('Calendly token refresh', () => {
  function updateClient(error: unknown = null, count = 1) {
    const chain: any = {}
    chain.eq = vi.fn(() => chain)
    chain.then = (
      onFulfilled: (value: { error: unknown; count: number | null }) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve({ error, count: error ? null : count }).then(onFulfilled, onRejected)
    const update = vi.fn(() => chain)
    return {
      client: { from: vi.fn(() => ({ update })) } as any,
      update,
      eq: chain.eq as ReturnType<typeof vi.fn>,
    }
  }

  const storedConnection = {
    id: 'connection-1',
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    tokenExpiresAt: '2026-08-03T12:01:00.000Z',
    userUri: 'https://api.calendly.com/users/U1',
  }

  it('persists refreshed credentials and returns the new lease', async () => {
    const { client, update, eq } = updateClient()
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 3600,
      }),
    })) as unknown as typeof fetch

    const refreshed = await refreshCalendlyToken(
      client,
      storedConnection,
      { clientId: 'client-id', clientSecret: 'client-secret' },
      fetchImpl,
    )

    expect(refreshed).toMatchObject({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
    })
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        status: 'active',
      }),
      { count: 'exact' },
    )
    const options = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1] as RequestInit
    expect(options.headers).toEqual(expect.objectContaining({
      'Content-Type': 'application/x-www-form-urlencoded',
    }))
    expect(options.body).toBeInstanceOf(URLSearchParams)
    expect((options.body as URLSearchParams).get('refresh_token')).toBe('old-refresh')
    expect(eq).toHaveBeenCalledWith('refresh_token', 'old-refresh')
  })

  it('marks the connection expired when Calendly rejects the refresh', async () => {
    const { client, update } = updateClient()
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 401,
    })) as unknown as typeof fetch

    await expect(refreshCalendlyToken(
      client,
      storedConnection,
      { clientId: 'client-id', clientSecret: 'client-secret' },
      fetchImpl,
    )).rejects.toThrow(/401/)

    expect(update).toHaveBeenCalledWith({ status: 'expired' }, { count: 'exact' })
  })

  it('fails closed when refreshed credentials cannot be persisted', async () => {
    const { client } = updateClient({ message: 'write failed' })
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 3600,
      }),
    })) as unknown as typeof fetch

    await expect(refreshCalendlyToken(
      client,
      storedConnection,
      { clientId: 'client-id', clientSecret: 'client-secret' },
      fetchImpl,
    )).rejects.toThrow(/write failed/)
  })

  it('does not overwrite a refresh token rotated by another worker', async () => {
    const { client } = updateClient(null, 0)
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_in: 3600,
      }),
    })) as unknown as typeof fetch

    await expect(refreshCalendlyToken(
      client,
      storedConnection,
      { clientId: 'client-id', clientSecret: 'client-secret' },
      fetchImpl,
    )).rejects.toThrow(/concurrent rotation race/)
  })

  it('shares one refresh across concurrent checks for the same connection', async () => {
    const originalClientId = process.env.CALENDLY_CLIENT_ID
    const originalClientSecret = process.env.CALENDLY_CLIENT_SECRET
    process.env.CALENDLY_CLIENT_ID = 'client-id'
    process.env.CALENDLY_CLIENT_SECRET = 'client-secret'
    const { client, update } = updateClient()
    let resolveFetch: (value: unknown) => void = () => {
      throw new Error('Deferred Calendly response was not initialized')
    }
    const fetchImpl = vi.fn(() => new Promise((resolve) => {
      resolveFetch = resolve
    })) as unknown as typeof fetch
    vi.stubGlobal('fetch', fetchImpl)
    const expiring = {
      ...storedConnection,
      tokenExpiresAt: new Date(Date.now() + 60_000).toISOString(),
    }

    try {
      const first = ensureFreshToken(client, expiring)
      const second = ensureFreshToken(client, expiring)
      await vi.waitFor(() => {
        expect(fetchImpl).toHaveBeenCalledTimes(1)
      })
      resolveFetch({
        ok: true,
        json: async () => ({
          access_token: 'new-access',
          refresh_token: 'new-refresh',
          expires_in: 3600,
        }),
      })

      const [firstResult, secondResult] = await Promise.all([first, second])
      expect(firstResult).toEqual(secondResult)
      expect(fetchImpl).toHaveBeenCalledTimes(1)
      expect(update).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      if (originalClientId === undefined) delete process.env.CALENDLY_CLIENT_ID
      else process.env.CALENDLY_CLIENT_ID = originalClientId
      if (originalClientSecret === undefined) delete process.env.CALENDLY_CLIENT_SECRET
      else process.env.CALENDLY_CLIENT_SECRET = originalClientSecret
    }
  })
})
