import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MeetingError } from '@/lib/meetings/errors'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom }
const mockFetchYouTubeTranscript = vi.fn()
const mockProcessMeetingSummary = vi.fn()
const mockEvaluateMediaGate = vi.fn()
const mockConsumeMediaUsage = vi.fn()
const mockTriggerYouTubeWorker = vi.fn()

vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))
const mockTranscribeYouTubeViaWhisperFallback = vi.fn()

vi.mock('@/lib/meetings/youtube', () => ({
  fetchYouTubeTranscript: (...args: any[]) => mockFetchYouTubeTranscript(...args),
  parseYouTubeUrl: () => ({ videoId: 'abc123' }),
}))
vi.mock('@/lib/meetings/youtubeFallback', () => ({ transcribeYouTubeViaWhisperFallback: (...args: any[]) => mockTranscribeYouTubeViaWhisperFallback(...args) }))
vi.mock('@/lib/meetings/youtubeWorkerAuth', () => ({
  triggerYouTubeWorker: (...args: any[]) => mockTriggerYouTubeWorker(...args),
}))
vi.mock('@/lib/meetings/summary', () => ({ processMeetingSummary: (...args: any[]) => mockProcessMeetingSummary(...args) }))
vi.mock('@/lib/billing/mediaEntitlements', () => ({
  evaluateMediaGate: (...args: any[]) => mockEvaluateMediaGate(...args),
  consumeMediaUsage: (...args: any[]) => mockConsumeMediaUsage(...args),
}))

import { POST } from './route'

const originalVideoFlag = process.env.FEATURE_VIDEO_SUMMARIES

afterEach(() => {
  if (originalVideoFlag === undefined) delete process.env.FEATURE_VIDEO_SUMMARIES
  else process.env.FEATURE_VIDEO_SUMMARIES = originalVideoFlag
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.FEATURE_VIDEO_SUMMARIES = 'true'
  mockEvaluateMediaGate.mockResolvedValue({
    ok: true,
    decision: 'allowed',
    reasonCode: 'PLAN_OK',
    queueTier: 'pro',
    availableAfter: null,
    estimatedReadyAt: null,
  })
  mockConsumeMediaUsage.mockResolvedValue(undefined)
  mockTriggerYouTubeWorker.mockResolvedValue(undefined)
  mockTranscribeYouTubeViaWhisperFallback.mockRejectedValue(new MeetingError('YOUTUBE_FALLBACK_DOWNLOAD_FAILED', 'fallback unavailable'))
})

describe('POST /api/meetings/youtube/summary', () => {
  it('TC-MTG-YT-FLAG-01: returns 503 FEATURE_DISABLED while video summaries are switched off (MTG-018)', async () => {
    process.env.FEATURE_VIDEO_SUMMARIES = 'false'

    const res = await POST(new Request('http://localhost/api/meetings/youtube/summary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ intent: 'summarize_youtube', action_id: '11111111-1111-4111-8111-111111111111', url: 'https://www.youtube.com/watch?v=abc123' }) }))
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.code).toBe('FEATURE_DISABLED')
    expect(mockGetUser).not.toHaveBeenCalled()
    expect(mockEvaluateMediaGate).not.toHaveBeenCalled()
  })

  it('rejects requests that were not initiated by the explicit YouTube action', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })

    const req = new Request('http://localhost/api/meetings/youtube/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=abc123' }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.code).toBe('YOUTUBE_SUMMARY_VALIDATION_FAILED')
    expect(mockFetchYouTubeTranscript).not.toHaveBeenCalled()
  })

  it('TC-MTG-YT-GATE-00: returns 403 when media gate denies feature', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockEvaluateMediaGate.mockResolvedValue({
      ok: false,
      decision: 'upgrade_required',
      reasonCode: 'PLAN_LOCKED',
      queueTier: 'free',
      availableAfter: null,
      estimatedReadyAt: null,
    })

    const req = new Request('http://localhost/api/meetings/youtube/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'summarize_youtube', action_id: '11111111-1111-4111-8111-111111111111', url: 'https://www.youtube.com/watch?v=abc123' }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.code).toBe('YOUTUBE_SUMMARY_GATED')
  })

  it('TC-MTG-YT-00: queues the Cloud Run fallback when captions are unavailable', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockFetchYouTubeTranscript.mockRejectedValue(new MeetingError('YOUTUBE_TRANSCRIPT_UNAVAILABLE', 'no captions'))
    const single = vi.fn().mockResolvedValue({ data: { id: 'job-1' }, error: null })
    const select = vi.fn(() => ({ single }))
    const insertJob = vi.fn(() => ({ select }))
    const insertItem = vi.fn().mockResolvedValue({ error: null })
    mockFrom.mockImplementation((table: string) => {
      if (table === 'youtube_summary_jobs') return { insert: insertJob }
      if (table === 'youtube_summary_job_items') return { insert: insertItem }
      return {}
    })

    const req = new Request('http://localhost/api/meetings/youtube/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'summarize_youtube', action_id: '11111111-1111-4111-8111-111111111111', url: 'https://www.youtube.com/watch?v=abc123' }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(202)
    expect(body.code).toBe('YOUTUBE_SUMMARY_JOB_QUEUED')
    expect(body.job_id).toBe('job-1')
    expect(mockTriggerYouTubeWorker).toHaveBeenCalledOnce()
  })

  it('TC-MTG-YT-01: creates meeting from youtube transcript and returns success', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockFetchYouTubeTranscript.mockResolvedValue({ videoId: 'abc123', transcript: 'hello world. this is a test.', language: 'en' })

    const insertSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const insertSelect = vi.fn(() => ({ single: insertSingle }))
    const insert = vi.fn(() => ({ select: insertSelect }))

    const upsertSegments = vi.fn(() => Promise.resolve({ error: null }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { insert }
      if (table === 'meeting_transcript_segments') return { upsert: upsertSegments }
      return {}
    })

    const req = new Request('http://localhost/api/meetings/youtube/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intent: 'summarize_youtube', action_id: '11111111-1111-4111-8111-111111111111', url: 'https://www.youtube.com/watch?v=abc123' }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.code).toBe('YOUTUBE_SUMMARY_OK')
    expect(body.meeting_id).toBe('m1')
    expect(mockProcessMeetingSummary).toHaveBeenCalled()
  })
})
