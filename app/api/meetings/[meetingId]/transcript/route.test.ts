// PR5 contract tests: meeting transcript endpoint
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = {
  auth: { getUser: mockGetUser },
  from: mockFrom,
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('GET /api/meetings/[meetingId]/transcript', () => {
  it('TC-MTG-TX-01: returns 401 when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'Unauthorized' } })

    const res = await GET(new Request('http://localhost/api/meetings/m1/transcript'), { params: { meetingId: 'm1' } })

    expect(res.status).toBe(401)
  })

  it('TC-MTG-TX-02: rejects transcript access to non-owned meeting', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

    const maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqId = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqId }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select }
      return {}
    })

    const res = await GET(new Request('http://localhost/api/meetings/m1/transcript'), { params: { meetingId: 'm1' } })

    expect(res.status).toBe(404)
  })

  it('TC-MTG-TX-03: returns transcript segments ordered by segment_index', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

    const meetingMaybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const meetingEqUser = vi.fn(() => ({ maybeSingle: meetingMaybeSingle }))
    const meetingEqId = vi.fn(() => ({ eq: meetingEqUser }))
    const meetingSelect = vi.fn(() => ({ eq: meetingEqId }))

    const segments = [
      { segment_index: 0, text: 'hello' },
      { segment_index: 1, text: 'world' },
    ]
    const order = vi.fn(() => Promise.resolve({ data: segments, error: null }))
    const txEq = vi.fn(() => ({ order }))
    const txSelect = vi.fn(() => ({ eq: txEq }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select: meetingSelect }
      if (table === 'meeting_transcript_segments') return { select: txSelect }
      return {}
    })

    const res = await GET(new Request('http://localhost/api/meetings/m1/transcript'), { params: { meetingId: 'm1' } })
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(txEq).toHaveBeenCalledWith('meeting_id', 'm1')
    expect(order).toHaveBeenCalledWith('segment_index', { ascending: true })
    expect(json.data).toEqual(segments)
  })
  it('TC-MTG-TX-04: after_index returns only segments past that index', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

    const meetingMaybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const meetingSelect = vi.fn(() => ({ eq: () => ({ eq: () => ({ maybeSingle: meetingMaybeSingle }) }) }))

    const order = vi.fn(() => Promise.resolve({ data: [{ segment_index: 5, text: 'new' }], error: null }))
    const gt = vi.fn(() => ({ order }))
    const txSelect = vi.fn(() => ({ eq: () => ({ gt }) }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select: meetingSelect }
      if (table === 'meeting_transcript_segments') return { select: txSelect }
      return {}
    })

    const res = await GET(new Request('http://localhost/api/meetings/m1/transcript?after_index=4'), { params: { meetingId: 'm1' } })

    expect(res.status).toBe(200)
    expect(gt).toHaveBeenCalledWith('segment_index', 4)
    expect((await res.json()).data).toEqual([{ segment_index: 5, text: 'new' }])
  })

  it('TC-MTG-TX-05: selects only the columns readers render', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

    const meetingMaybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const meetingSelect = vi.fn(() => ({ eq: () => ({ eq: () => ({ maybeSingle: meetingMaybeSingle }) }) }))
    const order = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const txSelect = vi.fn((_columns: string) => ({ eq: () => ({ order }) }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select: meetingSelect }
      if (table === 'meeting_transcript_segments') return { select: txSelect }
      return {}
    })

    await GET(new Request('http://localhost/api/meetings/m1/transcript'), { params: Promise.resolve({ meetingId: 'm1' }) })

    const columns = String(txSelect.mock.calls[0]?.[0]).split(',')
    expect(columns).toEqual(['segment_index', 'text', 'speaker_label', 'started_at_ms', 'ended_at_ms'])
  })
})
