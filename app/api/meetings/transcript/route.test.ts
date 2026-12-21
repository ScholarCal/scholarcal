import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = {
  auth: { getUser: mockGetUser },
  from: mockFrom,
}

const mockIngestTranscriptChunk = vi.fn()
const mockIsMeetingsV1Enabled = vi.fn(() => true)

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))
vi.mock('@/lib/meetings/ingestion', () => ({
  ingestTranscriptChunk: (...args: any[]) => mockIngestTranscriptChunk(...args),
}))
vi.mock('@/lib/meetings/featureFlags', () => ({
  isMeetingsV1Enabled: () => mockIsMeetingsV1Enabled(),
}))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockIsMeetingsV1Enabled.mockReturnValue(true)
})

describe('POST /api/meetings/transcript', () => {
  it('TC-MTG-TR-01: returns 503 when meetings feature is disabled', async () => {
    mockIsMeetingsV1Enabled.mockReturnValue(false)
    const req = new Request('http://localhost/api/meetings/transcript', { method: 'POST', body: '{}' })
    const res = await POST(req)
    expect(res.status).toBe(503)
  })

  it('TC-MTG-TR-02: returns 401 when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'Unauthorized' } })
    const req = new Request('http://localhost/api/meetings/transcript', { method: 'POST', body: '{}' })
    const res = await POST(req)
    expect(res.status).toBe(401)
  })

  it('TC-MTG-TR-03: returns 400 for invalid request body', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const req = new Request('http://localhost/api/meetings/transcript', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meeting_id: 'm1', segments: 'bad' }),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it('TC-MTG-TR-04: ingests transcript chunks on valid payload', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })
    mockIngestTranscriptChunk.mockResolvedValue(undefined)

    const req = new Request('http://localhost/api/meetings/transcript', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meeting_id: '11111111-1111-4111-8111-111111111111',
        segments: [{ segment_index: 0, text: 'Alice: hello' }],
        completed: true,
      }),
    })

    const res = await POST(req)
    expect(res.status).toBe(200)
    expect(mockIngestTranscriptChunk).toHaveBeenCalledTimes(1)
  })
})
