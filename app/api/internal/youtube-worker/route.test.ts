import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MeetingError } from '@/lib/meetings/errors'

const mockCreateAdminClient = vi.fn()
const mockFetchYouTubeTranscript = vi.fn()
const mockCreateMeetingFromTranscript = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockCreateAdminClient(),
}))
vi.mock('@/lib/meetings/youtube', () => ({
  fetchYouTubeTranscript: (...args: unknown[]) => mockFetchYouTubeTranscript(...args),
}))
vi.mock('@/lib/meetings/youtubeSummary', () => ({
  createMeetingFromTranscript: (...args: unknown[]) => mockCreateMeetingFromTranscript(...args),
}))

import { POST as claimItem } from './claim/route'
import { POST as fetchCaptions } from './captions/route'
import { POST as completeItem } from './complete/route'

const originalSecret = process.env.YOUTUBE_WORKER_SECRET
const itemId = '11111111-1111-4111-8111-111111111111'
const leaseToken = '22222222-2222-4222-8222-222222222222'

function workerRequest(path: string, body: Record<string, unknown>, secret = 'worker-secret') {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.YOUTUBE_WORKER_SECRET = 'worker-secret'
})

afterEach(() => {
  if (originalSecret === undefined) delete process.env.YOUTUBE_WORKER_SECRET
  else process.env.YOUTUBE_WORKER_SECRET = originalSecret
})

describe('internal YouTube worker routes', () => {
  it('rejects an unauthorized claim before touching the database', async () => {
    const response = await claimItem(workerRequest('/api/internal/youtube-worker/claim', {}, 'wrong'))

    expect(response.status).toBe(401)
    expect(mockCreateAdminClient).not.toHaveBeenCalled()
  })

  it('atomically claims one item with a one-hour lease', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{ item_id: itemId, lease_token: leaseToken, video_url: 'https://youtu.be/abc123' }],
      error: null,
    })
    mockCreateAdminClient.mockReturnValue({ rpc })

    const response = await claimItem(workerRequest('/api/internal/youtube-worker/claim', {}))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.item.item_id).toBe(itemId)
    expect(rpc).toHaveBeenCalledWith('claim_youtube_summary_item', {
      p_lease_token: expect.stringMatching(/^[0-9a-f-]{36}$/),
      p_lease_seconds: 3600,
    })
  })

  it('answers an idle claim with one claim query and no other database work (PERF-009)', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null })
    const from = vi.fn()
    mockCreateAdminClient.mockReturnValue({ rpc, from })

    const response = await claimItem(workerRequest('/api/internal/youtube-worker/claim', {}))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ item: null })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(from).not.toHaveBeenCalled()
  })

  it('uses the authenticated caption fast path before worker audio extraction', async () => {
    mockFetchYouTubeTranscript.mockResolvedValue({ transcript: 'Caption transcript' })

    const response = await fetchCaptions(workerRequest('/api/internal/youtube-worker/captions', {
      url: 'https://www.youtube.com/watch?v=abc123',
    }))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toEqual({ transcript: 'Caption transcript', ingestion_method: 'captions' })
    expect(mockFetchYouTubeTranscript).toHaveBeenCalledWith('https://www.youtube.com/watch?v=abc123')
  })

  it.each([
    ['YOUTUBE_TRANSCRIPT_UNAVAILABLE', 404],
    ['YOUTUBE_TRANSCRIPT_BLOCKED', 404],
    ['YOUTUBE_TRANSCRIPT_NETWORK', 404],
    ['YOUTUBE_VIDEO_UNAVAILABLE', 410],
    ['SOMETHING_ELSE', 502],
  ])('TC-MTG-YTW-CAP-01: a caption failure %s answers %s (MTG-016)', async (code, status) => {
    mockFetchYouTubeTranscript.mockRejectedValue(new MeetingError(code, `reason for ${code}`))

    const response = await fetchCaptions(workerRequest('/api/internal/youtube-worker/captions', {
      url: 'https://www.youtube.com/watch?v=abc123',
    }))
    const body = await response.json()

    expect(response.status).toBe(status)
    expect(body.code).toBe(code)
  })

  it('settles a failed item only for its active lease', async () => {
    const itemQuery: any = {
      select: vi.fn(() => itemQuery),
      eq: vi.fn(() => itemQuery),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: itemId,
          job_id: '33333333-3333-4333-8333-333333333333',
          user_id: '44444444-4444-4444-8444-444444444444',
          video_id: 'abc123',
          video_url: 'https://youtu.be/abc123',
          title: 'Video',
          status: 'processing',
          meeting_id: null,
          lease_token: leaseToken,
        },
        error: null,
      }),
    }
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null })
    mockCreateAdminClient.mockReturnValue({
      from: vi.fn(() => itemQuery),
      rpc,
    })

    const response = await completeItem(workerRequest('/api/internal/youtube-worker/complete', {
      status: 'failed',
      item_id: itemId,
      lease_token: leaseToken,
      error: 'download failed',
    }))

    expect(response.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('settle_youtube_summary_item', expect.objectContaining({
      p_item_id: itemId,
      p_lease_token: leaseToken,
      p_status: 'failed',
      p_error: 'download failed',
    }))
  })

  it('rejects a completion from an expired or replaced lease', async () => {
    const itemQuery: any = {
      select: vi.fn(() => itemQuery),
      eq: vi.fn(() => itemQuery),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: itemId,
          status: 'processing',
          meeting_id: null,
          lease_token: '55555555-5555-4555-8555-555555555555',
        },
        error: null,
      }),
    }
    const rpc = vi.fn()
    mockCreateAdminClient.mockReturnValue({ from: vi.fn(() => itemQuery), rpc })

    const response = await completeItem(workerRequest('/api/internal/youtube-worker/complete', {
      status: 'failed',
      item_id: itemId,
      lease_token: leaseToken,
      error: 'late callback',
    }))

    expect(response.status).toBe(409)
    expect(rpc).not.toHaveBeenCalled()
  })

  it.each([false, true])('completes captions with the original credit reservation mode %s', async credit_reserved => {
    const itemQuery: any = {
      select: vi.fn(() => itemQuery),
      eq: vi.fn(() => itemQuery),
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: itemId,
          credit_reserved,
          job_id: '33333333-3333-4333-8333-333333333333',
          user_id: '44444444-4444-4444-8444-444444444444',
          video_id: 'abc123',
          video_url: 'https://youtu.be/abc123',
          title: 'Video',
          status: 'processing',
          meeting_id: null,
          lease_token: leaseToken,
        },
        error: null,
      }),
    }
    const meetingQuery: any = {
      select: vi.fn(() => meetingQuery),
      eq: vi.fn(() => meetingQuery),
      contains: vi.fn(() => meetingQuery),
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'meeting-1' }, error: null }),
    }
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null })
    mockCreateAdminClient.mockReturnValue({
      from: vi.fn((table: string) => table === 'meeting_sessions' ? meetingQuery : itemQuery),
      rpc,
    })

    const response = await completeItem(workerRequest('/api/internal/youtube-worker/complete', {
      status: 'completed',
      item_id: itemId,
      lease_token: leaseToken,
      transcript: 'Caption transcript',
      ingestion_method: 'captions',
    }))

    expect(response.status).toBe(200)
    expect(mockCreateMeetingFromTranscript).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledWith(credit_reserved ? 'credit_finish_video' : 'settle_youtube_summary_item', expect.objectContaining({
      p_status: 'completed',
      p_meeting_id: 'meeting-1',
      p_ingestion_method: 'captions',
    }))
  })
})
