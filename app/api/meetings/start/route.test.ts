import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockFrom = vi.fn()
const mockRpc = vi.fn()
const mockSupabase = { from: mockFrom, rpc: mockRpc }
const mockSafelyRefundWeeklyFeatureUsage = vi.hoisted(() => vi.fn())
const mockCreateZoomObfToken = vi.hoisted(() => vi.fn())
const mockProviderStart = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))
vi.mock('@/lib/meetings/featureFlags', () => ({ isMeetingsV1Enabled: () => true }))
vi.mock('@/lib/billing/weeklyEntitlementsServer', () => ({
  safelyRefundWeeklyFeatureUsage: (...args: unknown[]) => mockSafelyRefundWeeklyFeatureUsage(...args),
}))
vi.mock('@/lib/integrations/zoom', () => ({
  createZoomObfToken: (...args: unknown[]) => mockCreateZoomObfToken(...args),
}))
vi.mock('@/lib/meetings/provider', () => ({
  getMeetingsProvider: () => ({ start: mockProviderStart }),
}))

import { POST } from './route'

function request(meetingUrl?: string, requireProvider = false) {
  return new Request('http://localhost/api/meetings/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer extension-access-token',
    },
    body: JSON.stringify({
      title: 'Biology lecture',
      participants: [],
      ...(requireProvider ? { require_provider: true } : {}),
      source: 'manual',
      ...(meetingUrl ? { meeting_url: meetingUrl } : {}),
      capture: { audio: true, screen: false, system_audio: false },
      context: { workspace: 'personal', tags: ['extension', 'lecture'] },
      consent: { user_confirmed_recording: true, disclaimer_version: 'extension-v1' },
    }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockSafelyRefundWeeklyFeatureUsage.mockResolvedValue(undefined)
  mockCreateZoomObfToken.mockResolvedValue('single-use-obf')
  mockProviderStart.mockResolvedValue({ external_session_id: 'provider-session', started_at: '2026-07-14T20:00:00.000Z' })
  delete process.env.MEETILY_BASE_URL
  delete process.env.ZOOM_MEETING_CAPTURE_MODE
  mockRpc.mockResolvedValue({
    data: {
      allowed: true,
      reservationId: '11111111-1111-4111-8111-111111111111',
      feature: 'meetings_recorded',
      tier: 'free',
      limit: 1,
      used: 1,
      requested: 1,
      remaining: 0,
      weekStart: '2026-07-13T00:00:00.000Z',
      resetAt: '2026-07-20T00:00:00.000Z',
      idempotent: false,
    },
    error: null,
  })
})

describe('POST /api/meetings/start', () => {
  it('declines a bot-only start before reserving usage when the bridge is unavailable', async () => {
    mockAuthenticateRequest.mockResolvedValue({ supabase: mockSupabase, user: { id: 'u1' }, authMode: 'bearer' })
    const response = await POST(request('https://meet.google.com/abc-defg-hij', true))
    expect(response.status).toBe(503)
    expect(mockRpc).not.toHaveBeenCalled()
    expect(mockProviderStart).not.toHaveBeenCalled()
  })

  it('supports extension Bearer authentication through request auth', async () => {
    mockAuthenticateRequest.mockResolvedValue(null)
    const req = request()

    const response = await POST(req)

    expect(response.status).toBe(401)
    expect(mockAuthenticateRequest).toHaveBeenCalledWith(req)
  })

  it('creates a consented extension recording session for the authenticated user', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      supabase: mockSupabase,
      user: { id: 'user-1' },
      authMode: 'bearer',
    })
    const single = vi.fn().mockResolvedValue({
      data: { id: 'meeting-1', status: 'recording', started_at: '2026-07-14T20:00:00.000Z' },
    })
    const select = vi.fn(() => ({ single }))
    const insert = vi.fn(() => ({ select }))
    mockFrom.mockReturnValue({ insert })

    const response = await POST(request())
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.data.meeting_id).toBe('meeting-1')
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 'user-1',
      title: 'Biology lecture',
      consent_confirmed: true,
      capture_audio: true,
      capture_system_audio: false,
      tags: ['extension', 'lecture'],
      usage_reservation_id: '11111111-1111-4111-8111-111111111111',
    }))
  })

  it('mints and forwards an OBF token for an external Zoom meeting without persisting it', async () => {
    process.env.MEETILY_BASE_URL = 'https://recorder.example.com'
    process.env.ZOOM_MEETING_CAPTURE_MODE = 'obf'
    mockAuthenticateRequest.mockResolvedValue({
      supabase: mockSupabase, user: { id: 'user-1' }, authMode: 'bearer',
    })
    const single = vi.fn().mockResolvedValue({
      data: { id: 'meeting-zoom', status: 'recording', started_at: '2026-07-14T20:00:00.000Z' }, error: null,
    })
    const insert = vi.fn(() => ({ select: vi.fn(() => ({ single })) }))
    mockFrom.mockReturnValue({ insert })

    const response = await POST(request('https://acme.zoom.us/j/123456789'))

    expect(response.status).toBe(200)
    expect(mockCreateZoomObfToken).toHaveBeenCalledWith(mockSupabase, 'user-1')
    expect(mockProviderStart).toHaveBeenCalledWith(
      expect.objectContaining({ meeting_url: 'https://acme.zoom.us/j/123456789' }),
      { provider: 'zoom', mode: 'obf', obf_token: 'single-use-obf' },
    )
    const stored = (insert.mock.calls as unknown as Array<[Record<string, any>]>)[0][0]
    expect(JSON.stringify(stored)).not.toContain('single-use-obf')
    expect(stored.metadata.zoom_join_mode).toBe('obf')
  })

  it('returns the shared weekly limit response before starting a recorder', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      supabase: mockSupabase,
      user: { id: 'user-1' },
      authMode: 'bearer',
    })
    mockRpc.mockResolvedValue({
      data: {
        allowed: false,
        reservationId: null,
        feature: 'meetings_recorded',
        tier: 'free',
        limit: 1,
        used: 1,
        requested: 1,
        remaining: 0,
        weekStart: '2026-07-13T00:00:00.000Z',
        resetAt: '2026-07-20T00:00:00.000Z',
        idempotent: false,
      },
      error: null,
    })

    const response = await POST(request())

    expect(response.status).toBe(429)
    await expect(response.json()).resolves.toMatchObject({
      code: 'USAGE_LIMIT_REACHED',
      feature: 'recorded_meetings',
    })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('returns the original meeting for an idempotent retry without starting or refunding again', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      supabase: mockSupabase,
      user: { id: 'user-1' },
      authMode: 'bearer',
    })
    mockRpc.mockResolvedValue({
      data: {
        allowed: true,
        reservationId: '11111111-1111-4111-8111-111111111111',
        feature: 'meetings_recorded',
        tier: 'free',
        limit: 1,
        used: 1,
        requested: 1,
        remaining: 0,
        weekStart: '2026-07-13T00:00:00.000Z',
        resetAt: '2026-07-20T00:00:00.000Z',
        idempotent: true,
      },
      error: null,
    })
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: 'meeting-1',
        status: 'recording',
        started_at: '2026-07-14T20:00:00.000Z',
        metadata: { external_session_id: 'local-original' },
      },
      error: null,
    })
    const is = vi.fn(() => ({ maybeSingle }))
    const reservationEq = vi.fn(() => ({ is }))
    const userEq = vi.fn(() => ({ eq: reservationEq }))
    const select = vi.fn(() => ({ eq: userEq }))
    mockFrom.mockReturnValue({ select })

    const response = await POST(request())

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      code: 'MEETING_START_IDEMPOTENT',
      data: {
        meeting_id: 'meeting-1',
        external_session_id: 'local-original',
      },
    })
    expect(mockFrom).toHaveBeenCalledTimes(1)
    expect(mockSafelyRefundWeeklyFeatureUsage).not.toHaveBeenCalled()
  })

  it('does not steal or refund an idempotent reservation while its owner is still starting', async () => {
    mockAuthenticateRequest.mockResolvedValue({
      supabase: mockSupabase,
      user: { id: 'user-1' },
      authMode: 'bearer',
    })
    mockRpc.mockResolvedValue({
      data: {
        allowed: true,
        reservationId: '11111111-1111-4111-8111-111111111111',
        feature: 'meetings_recorded',
        tier: 'free',
        limit: 1,
        used: 1,
        requested: 1,
        remaining: 0,
        weekStart: '2026-07-13T00:00:00.000Z',
        resetAt: '2026-07-20T00:00:00.000Z',
        idempotent: true,
      },
      error: null,
    })
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    const is = vi.fn(() => ({ maybeSingle }))
    const reservationEq = vi.fn(() => ({ is }))
    const userEq = vi.fn(() => ({ eq: reservationEq }))
    mockFrom.mockReturnValue({ select: vi.fn(() => ({ eq: userEq })) })

    const response = await POST(request())

    expect(response.status).toBe(409)
    expect(response.headers.get('Retry-After')).toBe('2')
    await expect(response.json()).resolves.toMatchObject({ code: 'MEETING_START_IN_PROGRESS' })
    expect(mockSafelyRefundWeeklyFeatureUsage).not.toHaveBeenCalled()
  })
})
