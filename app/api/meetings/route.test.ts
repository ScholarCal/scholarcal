// PR5 contract tests: meetings list endpoint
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

describe('GET /api/meetings', () => {
  it('TC-MTG-LIST-01: returns 401 when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'Unauthorized' } })

    const res = await GET(new Request('http://localhost/api/meetings'))

    expect(res.status).toBe(401)
  })

  it('TC-MTG-LIST-02: returns user-scoped meetings sorted newest-first', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

    const data = [
      { id: 'm2', user_id: 'user-1', title: 'Design review', status: 'completed' },
      { id: 'm1', user_id: 'user-1', title: 'Standup', status: 'processing' },
    ]

    const range = vi.fn(() => Promise.resolve({ data, error: null, count: data.length }))
    const order = vi.fn(() => ({ range }))
    const eq = vi.fn(() => ({ order }))
    const select = vi.fn(() => ({ eq }))
    mockFrom.mockReturnValue({ select })

    const res = await GET(new Request('http://localhost/api/meetings'))
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(select).toHaveBeenCalled()
    expect(eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(order).toHaveBeenCalledWith('started_at', { ascending: false })
    expect(range).toHaveBeenCalledWith(0, 19)
    expect(json.data).toEqual(data)
    expect(json.count).toBe(2)
  })

  it('TC-MTG-LIST-03: recording rows carry when audio or transcript last arrived (MTG-025)', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    const data = [
      { id: 'live', status: 'recording' },
      { id: 'done', status: 'completed' },
      { id: 'provider', status: 'recording' },
      { id: 'silent', status: 'recording' },
    ]
    const meetings = { select: vi.fn(() => ({ eq: vi.fn(() => ({ order: vi.fn(() => ({ range: vi.fn(async () => ({ data, error: null, count: 3 })) })) })) })) }
    // 'live' uploads audio; 'provider' is an external recorder that only
    // delivers transcript text; 'silent' has neither.
    const newest: Record<string, Record<string, string>> = {
      meeting_audio_segment_jobs: { live: '2026-11-20T04:30:00Z' },
      meeting_transcript_segments: { live: '2026-11-20T04:29:00Z', provider: '2026-11-20T04:31:00Z' },
    }
    const table = (name: string) => ({
      select: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn((_column: string, meetingId: string) => ({
        order: vi.fn(() => ({
          limit: vi.fn(async () => ({ data: newest[name][meetingId] ? [{ created_at: newest[name][meetingId] }] : [], error: null })),
        })),
      })) })) })),
    })
    mockFrom.mockImplementation((name: string) => (name === 'meeting_sessions' ? meetings : table(name)))

    const json = await (await GET(new Request('http://localhost/api/meetings'))).json()
    expect(json.data).toEqual([
      { id: 'live', status: 'recording', last_activity_at: '2026-11-20T04:30:00Z' },
      { id: 'done', status: 'completed' },
      { id: 'provider', status: 'recording', last_activity_at: '2026-11-20T04:31:00Z' },
      { id: 'silent', status: 'recording', last_activity_at: null },
    ])
  })

  it('TC-MTG-LIST-04: a failed audio lookup still returns the list', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    const data = [{ id: 'live', status: 'recording' }]
    const meetings = { select: vi.fn(() => ({ eq: vi.fn(() => ({ order: vi.fn(() => ({ range: vi.fn(async () => ({ data, error: null, count: 1 })) })) })) })) }
    const jobs = { select: vi.fn(() => { throw new Error('relation does not exist') }) }
    mockFrom.mockImplementation((name: string) => (name === 'meeting_sessions' ? meetings : jobs))

    const json = await (await GET(new Request('http://localhost/api/meetings'))).json()
    expect(json.data).toEqual(data)
  })
})
