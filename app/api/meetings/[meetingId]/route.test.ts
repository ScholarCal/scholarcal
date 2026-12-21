// PR5 contract tests: meeting detail endpoint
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

describe('GET /api/meetings/[meetingId]', () => {
  it('TC-PERF002-01: starts all artifact reads concurrently, only after the owner-scoped session read', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    const started: string[] = []
    let releaseSummary!: () => void
    const summary = new Promise((resolve) => { releaseSummary = () => resolve({ data: null, error: null }) })
    mockFrom.mockImplementation((table: string) => {
      const result = table === 'meeting_sessions'
        ? { data: { id: 'm1', title: 'Meeting', status: 'completed' }, error: null }
        : { data: table === 'notes' ? null : [], error: null }
      const execute = () => {
        started.push(table)
        return table === 'meeting_summaries' ? summary : Promise.resolve(result)
      }
      const q: any = {
        select: () => q, eq: () => q, is: () => q, order: () => q, limit: () => q,
        maybeSingle: execute,
        then: (resolve: any, reject: any) => execute().then(resolve, reject),
      }
      return q
    })
    const pending = GET(new Request('http://localhost/api/meetings/m1'), { params: Promise.resolve({ meetingId: 'm1' }) })
    // Drain the promise chain while the summary query is deliberately blocked:
    // sequential reads would stop at meeting_summaries and never start the rest.
    await new Promise((resolve) => setTimeout(resolve, 0))
    const concurrent = [...started]
    releaseSummary()
    expect((await pending).status).toBe(200)
    expect(concurrent).toEqual(expect.arrayContaining(['meeting_sessions', 'meeting_summaries', 'meeting_recommendations', 'meeting_action_items', 'notes']))
    expect(concurrent[0]).toBe('meeting_sessions')
  })

  it('TC-PERF002-02: reads no artifacts when the session is not the caller\'s', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    const started: string[] = []
    mockFrom.mockImplementation((table: string) => {
      const execute = () => {
        started.push(table)
        return Promise.resolve({ data: table === 'meeting_sessions' ? null : [], error: null })
      }
      const q: any = {
        select: () => q, eq: () => q, is: () => q, order: () => q, limit: () => q,
        maybeSingle: execute,
        then: (resolve: any, reject: any) => execute().then(resolve, reject),
      }
      return q
    })
    const res = await GET(new Request('http://localhost/api/meetings/m1'), { params: Promise.resolve({ meetingId: 'm1' }) })
    expect(res.status).toBe(404)
    expect(started).toEqual(['meeting_sessions'])
  })

  it('TC-MTG-DETAIL-01: returns 401 when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'Unauthorized' } })

    const res = await GET(new Request('http://localhost/api/meetings/m1'), { params: { meetingId: 'm1' } })

    expect(res.status).toBe(401)
  })

  it('TC-MTG-DETAIL-02: returns 404 when no meeting exists for user', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

    const maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqId = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqId }))
    mockFrom.mockReturnValue({ select })

    const res = await GET(new Request('http://localhost/api/meetings/m1'), { params: { meetingId: 'm1' } })

    expect(res.status).toBe(404)
    expect(eqId).toHaveBeenCalledWith('id', 'm1')
    expect(eqUser).toHaveBeenCalledWith('user_id', 'user-1')
  })

  it('TC-MTG-DETAIL-03: returns meeting detail with user scoping', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

    const meeting = {
      id: 'm1',
      title: 'Roadmap',
      status: 'completed',
      summary_status: 'ready',
      recommendations_status: 'ready',
      transcript_status: 'ready',
    }

    const maybeSingle = vi.fn(() => Promise.resolve({ data: meeting, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqId = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqId }))

    const summaryMaybeSingle = vi.fn(() => Promise.resolve({
      data: { summary_markdown: 'Summary', decisions: ['Ship it'], risks: ['Timeline'], follow_up_email_draft: 'Hi Isaac' },
      error: null,
    }))
    const summaryEqUser = vi.fn(() => ({ maybeSingle: summaryMaybeSingle }))
    const summaryEqMeeting = vi.fn(() => ({ eq: summaryEqUser }))
    const summarySelect = vi.fn(() => ({ eq: summaryEqMeeting }))

    const recEqUser = vi.fn(() => Promise.resolve({ data: [{ id: 'r1', title: 'Follow up' }], error: null }))
    const recEqMeeting = vi.fn(() => ({ eq: recEqUser }))
    const recSelect = vi.fn(() => ({ eq: recEqMeeting }))

    const actionEqUser = vi.fn(() => Promise.resolve({ data: [{ id: 'a1', title: 'Send memo', owner: 'Ethan', done: false }], error: null }))
    const actionEqMeeting = vi.fn(() => ({ eq: actionEqUser }))
    const actionSelect = vi.fn(() => ({ eq: actionEqMeeting }))

    // The note this meeting owns holds the editable copy of the summary.
    const noteMaybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'note-1' }, error: null }))
    const noteLimit = vi.fn(() => ({ maybeSingle: noteMaybeSingle }))
    const noteOrder = vi.fn(() => ({ limit: noteLimit }))
    const noteIsDeleted = vi.fn(() => ({ order: noteOrder }))
    const noteEqUser = vi.fn(() => ({ is: noteIsDeleted }))
    const noteEqMeeting = vi.fn(() => ({ eq: noteEqUser }))
    const noteSelect = vi.fn(() => ({ eq: noteEqMeeting }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select }
      if (table === 'meeting_summaries') return { select: summarySelect }
      if (table === 'meeting_recommendations') return { select: recSelect }
      if (table === 'meeting_action_items') return { select: actionSelect }
      if (table === 'notes') return { select: noteSelect }
      return {}
    })

    const res = await GET(new Request('http://localhost/api/meetings/m1'), { params: { meetingId: 'm1' } })
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.data).toEqual({
      ...meeting,
      summary_markdown: 'Summary',
      follow_up_email_draft: 'Hi Isaac',
      decisions: ['Ship it'],
      risks: ['Timeline'],
      recommendations: [{ id: 'r1', title: 'Follow up' }],
      action_items: [{ id: 'a1', title: 'Send memo', owner: 'Ethan', done: false }],
      note_id: 'note-1',
      // No meeting_live_insights mock here: the notes read fails quietly.
      lecture_notes: null,
    })
  })

  it('TC-MTG-DETAIL-04: still returns the meeting when it owns no note', async () => {
    // Meetings recorded before notes were linked have none, and looking for one
    // must not be able to break the endpoint.
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

    const meeting = { id: 'm1', title: 'Roadmap', status: 'completed' }
    const chain = (result: unknown) => {
      const maybeSingle = vi.fn(() => Promise.resolve({ data: result, error: null }))
      const eqUser = vi.fn(() => ({ maybeSingle }))
      const eqId = vi.fn(() => ({ eq: eqUser }))
      return vi.fn(() => ({ eq: eqId }))
    }
    const emptyList = () => {
      const eqUser = vi.fn(() => Promise.resolve({ data: [], error: null }))
      const eqMeeting = vi.fn(() => ({ eq: eqUser }))
      return vi.fn(() => ({ eq: eqMeeting }))
    }

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select: chain(meeting) }
      if (table === 'meeting_summaries') return { select: chain(null) }
      if (table === 'meeting_recommendations') return { select: emptyList() }
      if (table === 'meeting_action_items') return { select: emptyList() }
      // A client whose query builder cannot serve this shape must not 500.
      if (table === 'notes') return { select: () => { throw new Error('unsupported') } }
      return {}
    })

    const res = await GET(new Request('http://localhost/api/meetings/m1'), { params: { meetingId: 'm1' } })
    const json = await res.json()

    expect(res.status).toBe(200)
    expect(json.data.note_id).toBeNull()
  })
})

describe('GET /api/meetings/[meetingId] lecture notes (MTG-028)', () => {
  it('TC-MTG-LN-09: returns the saved live notes grouped, read with the owner filter', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    const insightFilters: Array<[string, unknown]> = []
    let insightPages = 0
    mockFrom.mockImplementation((table: string) => {
      const result = table === 'meeting_sessions'
        ? { data: { id: 'm1', title: 'Lecture', status: 'completed' }, error: null }
        : table === 'meeting_live_insights'
          ? { data: [
            { kind: 'question', text: 'What is a K-map?', answer: 'A grid.', transcript_ms: 4_000, created_at: null },
            { kind: 'topic', text: 'Boolean algebra', answer: null, transcript_ms: 1_000, created_at: null },
          ], error: null }
          : { data: table === 'notes' || table === 'meeting_summaries' ? null : [], error: null }
      const q: any = {
        select: () => q,
        eq: (column: string, value: unknown) => { if (table === 'meeting_live_insights') insightFilters.push([column, value]); return q },
        is: () => q, order: () => q, limit: () => q,
        // Notes are paged: the second page is empty.
        range: () => Promise.resolve(insightPages++ === 0 ? result : { data: [], error: null }),
        maybeSingle: () => Promise.resolve(result),
        then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
      }
      return q
    })
    const res = await GET(new Request('http://localhost/api/meetings/m1'), { params: Promise.resolve({ meetingId: 'm1' }) })
    const json = await res.json()
    expect(res.status).toBe(200)
    expect(json.data.lecture_notes).toEqual({
      questions: [{ text: 'What is a K-map?', answer: 'A grid.', transcript_ms: 4_000 }],
      topics: [{ text: 'Boolean algebra', transcript_ms: 1_000 }],
      insights: [],
    })
    // Same owner/meeting filter on each page.
    expect(insightFilters).toEqual([['user_id', 'user-1'], ['meeting_id', 'm1'], ['user_id', 'user-1'], ['meeting_id', 'm1']])
  })

  it('TC-MTG-LN-10: a failed notes read still returns the meeting, with no notes', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockFrom.mockImplementation((table: string) => {
      const result = table === 'meeting_sessions'
        ? { data: { id: 'm1', title: 'Lecture', status: 'completed' }, error: null }
        : table === 'meeting_live_insights'
          ? { data: null, error: { message: 'relation "meeting_live_insights" does not exist' } }
          : { data: table === 'notes' || table === 'meeting_summaries' ? null : [], error: null }
      const q: any = {
        select: () => q, eq: () => q, is: () => q, order: () => q, limit: () => q,
        range: () => Promise.resolve(result),
        maybeSingle: () => Promise.resolve(result),
        then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
      }
      return q
    })
    const res = await GET(new Request('http://localhost/api/meetings/m1'), { params: Promise.resolve({ meetingId: 'm1' }) })
    expect(res.status).toBe(200)
    expect((await res.json()).data.lecture_notes).toBeNull()
  })
})
