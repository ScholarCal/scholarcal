import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = {
  auth: { getUser: mockGetUser },
  from: mockFrom,
}

const mockIsMeetingsV1Enabled = vi.fn(() => true)
const mockProcessMeetingArtifacts = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: async () => {
    const { data, error } = await mockGetUser()
    return error || !data?.user ? null : { supabase: mockSupabase, user: data.user, authMode: 'cookie' }
  },
}))
vi.mock('@/lib/meetings/featureFlags', () => ({
  isMeetingsV1Enabled: () => mockIsMeetingsV1Enabled(),
}))
vi.mock('@/lib/meetings/process', () => ({
  processMeetingArtifacts: (...args: any[]) => mockProcessMeetingArtifacts(...args),
}))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockIsMeetingsV1Enabled.mockReturnValue(true)
  mockProcessMeetingArtifacts.mockResolvedValue({
    followUpEventsCreated: 0,
    outcome: 'processed',
    retryAfterSeconds: null,
  })
})

describe('POST /api/meetings/[meetingId]/process', () => {
  it('TC-MTG-PR-01: returns 503 when feature is disabled', async () => {
    mockIsMeetingsV1Enabled.mockReturnValue(false)
    const req = new Request('http://localhost/api/meetings/m1/process', { method: 'POST', body: '{}' })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })
    expect(res.status).toBe(503)
  })

  it('TC-MTG-PR-02: returns 401 when unauthenticated', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: { message: 'Unauthorized' } })
    const req = new Request('http://localhost/api/meetings/m1/process', { method: 'POST', body: '{}' })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })
    expect(res.status).toBe(401)
  })

  it('TC-MTG-PR-03: returns 400 for invalid body', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const req = new Request('http://localhost/api/meetings/m1/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ generate_summary: 'yes' }),
    })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })
    expect(res.status).toBe(400)
  })

  it('TC-MTG-PR-04: processes summary/recommendations/action-items and marks completed', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', usage_reservation_id: 'reservation-1', recording_quota_exempt_reason: null }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') {
        return { select }
      }
      return {}
    })
    mockProcessMeetingArtifacts.mockResolvedValue({
      followUpEventsCreated: 0,
      outcome: 'processed',
      retryAfterSeconds: null,
    })

    const req = new Request('http://localhost/api/meetings/m1/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.follow_up_events_created).toBe(0)
    expect(mockProcessMeetingArtifacts).toHaveBeenCalledWith({
      db: mockSupabase,
      meetingId: 'm1',
      userId: 'u1',
      options: {
        create_follow_up_events: false,
        extract_action_items: true,
        generate_recommendations: true,
        generate_summary: true,
        style: 'briefing',
      },
    })
  })

  it('TC-MTG-PR-05: marks meeting failed when processing throws', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', usage_reservation_id: 'reservation-1', recording_quota_exempt_reason: null }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') {
        if (select.mock.calls.length === 0) return { select }
        return { update }
      }
      return {}
    })

    mockProcessMeetingArtifacts.mockRejectedValue(new Error('summary failed'))

    const req = new Request('http://localhost/api/meetings/m1/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })

    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })

    expect(res.status).toBe(500)
    expect(update).toHaveBeenCalledWith({ status: 'failed' })
  })

  it('returns 202 without marking failure when another request owns artifact generation', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', usage_reservation_id: 'reservation-1', recording_quota_exempt_reason: null }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })
    mockProcessMeetingArtifacts.mockResolvedValue({
      followUpEventsCreated: 0,
      outcome: 'in_progress',
      retryAfterSeconds: 11,
    })

    const req = new Request('http://localhost/api/meetings/m1/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })

    expect(res.status).toBe(202)
    expect(res.headers.get('Retry-After')).toBe('11')
    await expect(res.json()).resolves.toMatchObject({ code: 'MEETING_PROCESS_IN_PROGRESS' })
  })

  it('reports an idempotent completed retry from the durable artifact cache', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', usage_reservation_id: 'reservation-1', recording_quota_exempt_reason: null }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })
    mockProcessMeetingArtifacts.mockResolvedValue({
      followUpEventsCreated: 2,
      outcome: 'cached',
      retryAfterSeconds: null,
    })

    const req = new Request('http://localhost/api/meetings/m1/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      code: 'MEETING_PROCESS_ALREADY_COMPLETED',
      data: { follow_up_events_created: 2 },
    })
  })

  it('rejects a completed container that was never recorded before invoking paid processors', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const maybeSingle = vi.fn(() => Promise.resolve({
      data: {
        id: 'm1',
        usage_reservation_id: null,
        recording_quota_exempt_reason: null,
      },
      error: null,
    }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })

    const req = new Request('http://localhost/api/meetings/m1/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ code: 'MEETING_RECORDED_QUOTA_REQUIRED' })
    expect(mockProcessMeetingArtifacts).not.toHaveBeenCalled()
  })
})
