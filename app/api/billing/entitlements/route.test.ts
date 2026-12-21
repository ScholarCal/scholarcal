import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockGetWeeklyFeatureUsageSummary = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))

vi.mock('@/lib/billing/weeklyEntitlements', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/billing/weeklyEntitlements')>()
  return {
    ...original,
    getWeeklyFeatureUsageSummary: (...args: unknown[]) => mockGetWeeklyFeatureUsageSummary(...args),
  }
})

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('GET /api/billing/entitlements', () => {
  it('requires an authenticated web, native, or extension session', async () => {
    mockAuthenticateRequest.mockResolvedValue(null)
    const request = new Request('https://scholarcal.com/api/billing/entitlements')

    const response = await GET(request)

    expect(response.status).toBe(401)
    expect(mockAuthenticateRequest).toHaveBeenCalledWith(request)
  })

  it('returns normalized weekly usage for the active tier', async () => {
    const supabase = { rpc: vi.fn() }
    mockAuthenticateRequest.mockResolvedValue({ supabase, user: { id: 'user-1' }, authMode: 'bearer' })
    mockGetWeeklyFeatureUsageSummary.mockResolvedValue([
      {
        feature: 'notes_created',
        billingTier: 'pro',
        limit: 40,
        used: 6,
        remaining: 34,
        weekStart: '2026-07-13T00:00:00.000Z',
        resetAt: '2026-07-20T00:00:00.000Z',
      },
      {
        feature: 'meetings_transcription',
        billingTier: 'pro',
        limit: 180,
        used: 20,
        remaining: 160,
        weekStart: '2026-07-13T00:00:00.000Z',
        resetAt: '2026-07-20T00:00:00.000Z',
      },
    ])

    const response = await GET(new Request('https://scholarcal.com/api/billing/entitlements'))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      tier: 'pro',
      entitlements: [
        {
          feature: 'notes_created',
          limit: 40,
          used: 6,
          remaining: 34,
          reset_at: '2026-07-20T00:00:00.000Z',
        },
        {
          feature: 'meeting_transcription_minutes',
          limit: 180,
          used: 20,
          remaining: 160,
          reset_at: '2026-07-20T00:00:00.000Z',
        },
      ],
      features: { videoSummaries: expect.any(Boolean) },
    })
    expect(mockGetWeeklyFeatureUsageSummary).toHaveBeenCalledWith(supabase)
  })

  it('represents developer allowances as unlimited without fake numbers', async () => {
    mockAuthenticateRequest.mockResolvedValue({ supabase: {}, user: { id: 'dev-1' }, authMode: 'cookie' })
    mockGetWeeklyFeatureUsageSummary.mockResolvedValue([{
      feature: 'ai_scheduling',
      billingTier: 'dev',
      limit: null,
      used: 123,
      remaining: null,
      weekStart: '2026-07-13T00:00:00.000Z',
      resetAt: '2026-07-20T00:00:00.000Z',
    }])

    const response = await GET(new Request('https://scholarcal.com/api/billing/entitlements'))

    await expect(response.json()).resolves.toEqual({
      tier: 'dev',
      entitlements: [{
        feature: 'ai_scheduling',
        limit: null,
        used: 123,
        remaining: null,
        reset_at: '2026-07-20T00:00:00.000Z',
      }],
      features: { videoSummaries: expect.any(Boolean) },
    })
  })

  it('TC-MTG-YTGATE-07: reports the runtime FEATURE_VIDEO_SUMMARIES flag even when the build flag is off', async () => {
    mockAuthenticateRequest.mockResolvedValue({ supabase: { rpc: vi.fn() }, user: { id: 'user-1' }, authMode: 'bearer' })
    mockGetWeeklyFeatureUsageSummary.mockResolvedValue([])
    vi.stubEnv('NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES', 'false')
    vi.stubEnv('FEATURE_VIDEO_SUMMARIES', 'true')
    try {
      const body = await (await GET(new Request('https://scholarcal.com/api/billing/entitlements'))).json()
      expect(body.features).toEqual({ videoSummaries: true })
      vi.stubEnv('FEATURE_VIDEO_SUMMARIES', 'false')
      vi.stubEnv('NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES', 'true')
      const off = await (await GET(new Request('https://scholarcal.com/api/billing/entitlements'))).json()
      expect(off.features).toEqual({ videoSummaries: false })
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
