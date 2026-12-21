import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockFetchTranscript = vi.fn()
const mockCreateMeeting = vi.fn()
const mockEvaluateMediaGate = vi.fn()
const mockConsumeMediaUsage = vi.fn()
const mockMediaUsageSnapshot = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: vi.fn() }) }))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...a: unknown[]) => mockValidateApiKeyFromHeader(...a),
  requireScope: (...a: unknown[]) => mockRequireScope(...a),
}))
vi.mock('@/lib/meetings/youtube', () => ({
  fetchYouTubeTranscript: (...a: unknown[]) => mockFetchTranscript(...a),
  parseYouTubeUrl: () => ({ videoId: 'abc123' }),
}))
vi.mock('@/lib/meetings/youtubeSummary', () => ({
  createMeetingFromTranscript: (...a: unknown[]) => mockCreateMeeting(...a),
}))
vi.mock('@/lib/meetings/youtubeWorkerAuth', () => ({ triggerYouTubeWorker: vi.fn() }))
vi.mock('@/lib/billing/mediaEntitlements', () => ({
  evaluateMediaGate: (...a: unknown[]) => mockEvaluateMediaGate(...a),
  consumeMediaUsageForUser: (...a: unknown[]) => mockConsumeMediaUsage(...a),
  mediaUsageSnapshot: (...a: unknown[]) => mockMediaUsageSnapshot(...a),
}))

import { POST } from './route'

function req(body: unknown) {
  return new Request('http://localhost/api/public/v1/youtube/summary', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer k' },
    body: JSON.stringify(body),
  })
}
const URL_BODY = { url: 'https://youtube.com/watch?v=abc123' }

const originalVideoFlag = process.env.FEATURE_VIDEO_SUMMARIES

afterEach(() => {
  if (originalVideoFlag === undefined) delete process.env.FEATURE_VIDEO_SUMMARIES
  else process.env.FEATURE_VIDEO_SUMMARIES = originalVideoFlag
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.FEATURE_VIDEO_SUMMARIES = 'true'
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:write'] })
  mockRequireScope.mockReturnValue(true)
  mockEvaluateMediaGate.mockResolvedValue({ ok: true, decision: 'allowed', reasonCode: 'PLAN_OK', queueTier: 'pro', availableAfter: null, estimatedReadyAt: null })
  mockConsumeMediaUsage.mockResolvedValue(undefined)
})

describe('POST /api/public/v1/youtube/summary', () => {
  it('TC-PUB-YT-FLAG-01: returns 503 FEATURE_DISABLED while video summaries are switched off (MTG-018)', async () => {
    process.env.FEATURE_VIDEO_SUMMARIES = 'false'

    const res = await POST(req(URL_BODY))
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.code).toBe('FEATURE_DISABLED')
    expect(mockValidateApiKeyFromHeader).not.toHaveBeenCalled()
    expect(mockEvaluateMediaGate).not.toHaveBeenCalled()
  })

  it('ingests a video into a meeting the owner can read back', async () => {
    mockFetchTranscript.mockResolvedValue({ transcript: 'hello world' })
    mockCreateMeeting.mockResolvedValue({ meetingId: 'meeting-9', segmentCount: 3 })
    const response = await POST(req(URL_BODY))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.meeting_id).toBe('meeting-9')
    expect(body.video_id).toBe('abc123')
    expect(mockCreateMeeting.mock.calls[0][0].userId).toBe('user-1')
    // TC-PRC-API-04: usage is recorded against the key owner explicitly, not
    // through the auth.uid() RPC that a service-role client cannot satisfy.
    expect(mockConsumeMediaUsage).toHaveBeenCalledWith(expect.anything(), 'user-1', 'youtube_single', expect.anything(), 'meeting_session', 'meeting-9')
  })

  it('TC-PRC-API-02: returns 403 UPGRADE_REQUIRED when the plan has no video allowance', async () => {
    mockEvaluateMediaGate.mockResolvedValue({ ok: false, decision: 'upgrade_required', reasonCode: 'PLAN_LOCKED', tier: 'free' })
    mockMediaUsageSnapshot.mockResolvedValue({ feature: 'youtube_single', period: 'trial', limit: 1, used: 1, remaining: 0, daily_limit: null, daily_used: null, reset_at: null })
    const response = await POST(req(URL_BODY))
    const body = await response.json()
    expect(response.status).toBe(403)
    expect(body).toMatchObject({
      code: 'UPGRADE_REQUIRED',
      feature: 'youtube_summaries',
      tier: 'free',
      tier_name: 'Free',
      recommended_plan: 'pro',
      recommended_plan_name: 'Plus',
      remaining: 0,
    })
    expect(body.upgrade_url).toBe('http://localhost/pricing?checkout=pro_monthly&source=api')
    expect(mockFetchTranscript).not.toHaveBeenCalled()
  })

  it('TC-PRC-API-03: returns 402 QUOTA_EXCEEDED with limit, used, remaining and reset time', async () => {
    mockEvaluateMediaGate.mockResolvedValue({ ok: false, decision: 'quota_exceeded', reasonCode: 'MONTHLY_QUOTA_EXCEEDED', tier: 'pro' })
    mockMediaUsageSnapshot.mockResolvedValue({ feature: 'youtube_single', period: 'month', limit: 16, used: 16, remaining: 0, daily_limit: 2, daily_used: 0, reset_at: '2026-12-01T00:00:00.000Z' })
    const response = await POST(req(URL_BODY))
    const body = await response.json()
    expect(response.status).toBe(402)
    expect(body).toMatchObject({
      code: 'QUOTA_EXCEEDED',
      period: 'month',
      tier_name: 'Plus',
      limit: 16,
      used: 16,
      remaining: 0,
      reset_at: '2026-12-01T00:00:00.000Z',
      recommended_plan_name: 'Pro',
    })
    expect(body.upgrade_url).toContain('checkout=max_monthly')
    expect(mockFetchTranscript).not.toHaveBeenCalled()
  })

  it('rejects a missing url', async () => {
    const response = await POST(req({}))
    expect(response.status).toBe(400)
  })

  it('rejects a key without agent:write', async () => {
    mockRequireScope.mockReturnValue(false)
    const response = await POST(req(URL_BODY))
    expect(response.status).toBe(403)
  })

  it('rejects an invalid key', async () => {
    mockValidateApiKeyFromHeader.mockResolvedValue(null)
    const response = await POST(req(URL_BODY))
    expect(response.status).toBe(401)
  })
})
