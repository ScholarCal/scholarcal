import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom }
const mockFetchPlaylistVideos = vi.fn()
const mockEvaluateMediaGate = vi.fn()
const mockConsumeMediaUsage = vi.fn()
const mockTriggerYouTubeWorker = vi.fn()

vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))
vi.mock('@/lib/meetings/youtubePlaylist', () => ({ fetchPlaylistVideos: (...args: any[]) => mockFetchPlaylistVideos(...args) }))
vi.mock('@/lib/meetings/youtube', () => ({ fetchYouTubeTranscript: vi.fn() }))
vi.mock('@/lib/meetings/youtubeSummary', () => ({ createMeetingFromTranscript: vi.fn() }))
vi.mock('@/lib/meetings/youtubeWorkerAuth', () => ({
  triggerYouTubeWorker: (...args: any[]) => mockTriggerYouTubeWorker(...args),
}))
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
    queueTier: 'max',
    availableAfter: null,
    estimatedReadyAt: null,
  })
  mockConsumeMediaUsage.mockResolvedValue(undefined)
  mockTriggerYouTubeWorker.mockResolvedValue(undefined)
})

describe('POST /api/meetings/youtube/playlist/summary', () => {
  it('TC-MTG-YTPL-FLAG-01: returns 503 FEATURE_DISABLED while video summaries are switched off (MTG-018)', async () => {
    process.env.FEATURE_VIDEO_SUMMARIES = 'false'

    const res = await POST(new Request('http://localhost/api/meetings/youtube/playlist/summary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playlist_url: 'https://www.youtube.com/playlist?list=PL123' }) }))
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.code).toBe('FEATURE_DISABLED')
    expect(mockGetUser).not.toHaveBeenCalled()
    expect(mockEvaluateMediaGate).not.toHaveBeenCalled()
  })

  it('TC-MTG-YTPL-00: returns 403 when media gate denies feature', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockEvaluateMediaGate.mockResolvedValue({
      ok: false,
      decision: 'upgrade_required',
      reasonCode: 'PLAN_LOCKED',
      queueTier: 'free',
      availableAfter: null,
      estimatedReadyAt: null,
    })

    const req = new Request('http://localhost/api/meetings/youtube/playlist/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlist_url: 'https://www.youtube.com/playlist?list=PL123', max_items: 1 }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.code).toBe('YOUTUBE_PLAYLIST_GATED')
  })

  it('TC-MTG-YTPL-01: creates playlist job and queues items', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockFetchPlaylistVideos.mockResolvedValue({
      playlistId: 'PL123',
      videos: [{ videoId: 'v1', title: 'Video 1', url: 'https://www.youtube.com/watch?v=v1' }],
    })

    const jobSingle = vi.fn(() => Promise.resolve({ data: { id: 'job1' }, error: null }))
    const jobSelect = vi.fn(() => ({ single: jobSingle }))
    const insertJob = vi.fn(() => ({ select: jobSelect }))
    const insertItems = vi.fn(() => Promise.resolve({ error: null }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'youtube_summary_jobs') return { insert: insertJob, update: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: null })) })) })) }
      if (table === 'youtube_summary_job_items') return { insert: insertItems, update: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: null })) })) })) }
      return {}
    })

    const req = new Request('http://localhost/api/meetings/youtube/playlist/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlist_url: 'https://www.youtube.com/playlist?list=PL123', max_items: 1 }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(202)
    expect(body.code).toBe('YOUTUBE_PLAYLIST_JOB_QUEUED')
    expect(body.job_id).toBe('job1')
    expect(body.queue_tier).toBe('max')
    expect(mockTriggerYouTubeWorker).toHaveBeenCalledOnce()
  })

  it('TC-MTG-YTPL-02: returns delayed availability for pro waitlist jobs', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockEvaluateMediaGate.mockResolvedValue({
      ok: true,
      decision: 'allowed',
      reasonCode: 'PLAN_OK_DELAYED',
      queueTier: 'pro',
      availableAfter: '2026-03-26T13:00:00.000Z',
      estimatedReadyAt: '2026-03-26T15:00:00.000Z',
    })
    mockFetchPlaylistVideos.mockResolvedValue({
      playlistId: 'PL123',
      videos: [{ videoId: 'v1', title: 'Video 1', url: 'https://www.youtube.com/watch?v=v1' }],
    })

    const jobSingle = vi.fn(() => Promise.resolve({ data: { id: 'job2' }, error: null }))
    const jobSelect = vi.fn(() => ({ single: jobSingle }))
    const insertJob = vi.fn(() => ({ select: jobSelect }))
    const insertItems = vi.fn(() => Promise.resolve({ error: null }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'youtube_summary_jobs') return { insert: insertJob, update: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: null })) })) })) }
      if (table === 'youtube_summary_job_items') return { insert: insertItems, update: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: null })) })) })) }
      return {}
    })

    const req = new Request('http://localhost/api/meetings/youtube/playlist/summary', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playlist_url: 'https://www.youtube.com/playlist?list=PL123', max_items: 1 }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(202)
    expect(body.queue_tier).toBe('pro')
    expect(body.available_after).toBe('2026-03-26T13:00:00.000Z')
    expect(mockTriggerYouTubeWorker).not.toHaveBeenCalled()
  })
})
