import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
const mockProcessMeetingArtifacts = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))
vi.mock('@/lib/meetings/featureFlags', () => ({ isMeetingsV1Enabled: () => true }))
vi.mock('@/lib/meetings/process', () => ({
  processMeetingArtifacts: (...args: unknown[]) => mockProcessMeetingArtifacts(...args),
}))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockProcessMeetingArtifacts.mockResolvedValue({ followUpEventsCreated: 0 })
})

describe('POST /api/meetings/[meetingId]/stop', () => {
  it('uses request authentication so extension Bearer tokens are supported', async () => {
    mockAuthenticateRequest.mockResolvedValue(null)
    const request = new Request('http://localhost/api/meetings/meeting-1/stop', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer extension-access-token',
      },
      body: JSON.stringify({ finalize: true }),
    })

    const response = await POST(request, { params: Promise.resolve({ meetingId: 'meeting-1' }) })

    expect(response.status).toBe(401)
    expect(mockAuthenticateRequest).toHaveBeenCalledWith(request)
  })

  it('does not regress a completed final transcript back to processing', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: 'meeting-1',
        user_id: 'user-1',
        status: 'processing',
        metadata: { external_provider: 'noop' },
        transcript_status: 'ready',
      },
      error: null,
    })
    const selectEqUser = vi.fn(() => ({ maybeSingle }))
    const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
    const select = vi.fn(() => ({ eq: selectEqMeeting }))
    const updateEqUser = vi.fn().mockResolvedValue({ error: null })
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))
    const supabase = { from: vi.fn(() => ({ select, update })) }
    mockAuthenticateRequest.mockResolvedValue({
      supabase,
      user: { id: 'user-1' },
      authMode: 'bearer',
    })
    const request = new Request('http://localhost/api/meetings/meeting-1/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        finalize: true,
        generate_summary: true,
        generate_recommendations: true,
        client_will_process: true,
      }),
    })

    const response = await POST(request, { params: Promise.resolve({ meetingId: 'meeting-1' }) })

    expect(response.status).toBe(200)
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ transcript_status: 'ready' }))
    expect(mockProcessMeetingArtifacts).not.toHaveBeenCalled()
  })

  it('settles an empty recording as canceled instead of starting transcript processing', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: 'meeting-1',
        user_id: 'user-1',
        status: 'recording',
        metadata: { external_provider: 'noop' },
        transcript_status: 'processing',
      },
      error: null,
    })
    const selectEqUser = vi.fn(() => ({ maybeSingle }))
    const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
    const select = vi.fn(() => ({ eq: selectEqMeeting }))
    const updateEqUser = vi.fn().mockResolvedValue({ error: null })
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))
    const supabase = { from: vi.fn(() => ({ select, update })) }
    mockAuthenticateRequest.mockResolvedValue({
      supabase,
      user: { id: 'user-1' },
      authMode: 'cookie',
    })
    const request = new Request('http://localhost/api/meetings/meeting-1/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        finalize: false,
        generate_summary: false,
        generate_recommendations: false,
        client_will_process: true,
      }),
    })

    const response = await POST(request, { params: Promise.resolve({ meetingId: 'meeting-1' }) })
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body.code).toBe('MEETING_CANCELED')
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'canceled',
      transcript_status: 'failed',
    }))
    expect(mockProcessMeetingArtifacts).not.toHaveBeenCalled()
  })

  it('does not let a late cleanup cancel an already finalized meeting', async () => {
    const maybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: 'meeting-1',
        user_id: 'user-1',
        status: 'processing',
        metadata: { external_provider: 'noop' },
        transcript_status: 'ready',
      },
      error: null,
    })
    const selectEqUser = vi.fn(() => ({ maybeSingle }))
    const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
    const select = vi.fn(() => ({ eq: selectEqMeeting }))
    const update = vi.fn()
    const supabase = { from: vi.fn(() => ({ select, update })) }
    mockAuthenticateRequest.mockResolvedValue({
      supabase,
      user: { id: 'user-1' },
      authMode: 'cookie',
    })
    const request = new Request('http://localhost/api/meetings/meeting-1/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ finalize: false, client_will_process: true }),
    })

    const response = await POST(request, { params: Promise.resolve({ meetingId: 'meeting-1' }) })
    const body = await response.json()

    expect(response.status).toBe(409)
    expect(body.code).toBe('MEETING_ALREADY_FINALIZED')
    expect(update).not.toHaveBeenCalled()
  })

  it('returns a retryable error when a browser finalizes without transcript rows', async () => {
    const meetingMaybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: 'meeting-1',
        user_id: 'user-1',
        status: 'recording',
        metadata: { external_provider: 'noop' },
        transcript_status: 'processing',
      },
      error: null,
    })
    const meetingSelectEqUser = vi.fn(() => ({ maybeSingle: meetingMaybeSingle }))
    const meetingSelectEqMeeting = vi.fn(() => ({ eq: meetingSelectEqUser }))
    const meetingSelect = vi.fn(() => ({ eq: meetingSelectEqMeeting }))

    const segmentLimit = vi.fn().mockResolvedValue({ data: [], error: null })
    const segmentEqUser = vi.fn(() => ({ limit: segmentLimit }))
    const segmentEqMeeting = vi.fn(() => ({ eq: segmentEqUser }))
    const segmentSelect = vi.fn(() => ({ eq: segmentEqMeeting }))

    const updateEqUser = vi.fn().mockResolvedValue({ error: null })
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))
    const supabase = {
      from: vi.fn((table: string) => (
        table === 'meeting_transcript_segments'
          ? { select: segmentSelect }
          : { select: meetingSelect, update }
      )),
    }
    mockAuthenticateRequest.mockResolvedValue({
      supabase,
      user: { id: 'user-1' },
      authMode: 'cookie',
    })
    const request = new Request('http://localhost/api/meetings/meeting-1/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ finalize: true, client_will_process: true }),
    })

    const response = await POST(request, { params: Promise.resolve({ meetingId: 'meeting-1' }) })
    const body = await response.json()

    expect(response.status).toBe(422)
    expect(body.code).toBe('MEETING_TRANSCRIPT_EMPTY')
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      transcript_status: 'failed',
      summary_status: 'failed',
      recommendations_status: 'failed',
    }))
    expect(mockProcessMeetingArtifacts).not.toHaveBeenCalled()
  })

  it('finalizes a browser transcript from durable segments without a fake audio marker', async () => {
    const meetingMaybeSingle = vi.fn().mockResolvedValue({
      data: {
        id: 'meeting-1',
        user_id: 'user-1',
        status: 'recording',
        metadata: { external_provider: 'noop' },
        transcript_status: 'processing',
      },
      error: null,
    })
    const meetingSelectEqUser = vi.fn(() => ({ maybeSingle: meetingMaybeSingle }))
    const meetingSelectEqMeeting = vi.fn(() => ({ eq: meetingSelectEqUser }))
    const meetingSelect = vi.fn(() => ({ eq: meetingSelectEqMeeting }))

    const segmentLimit = vi.fn().mockResolvedValue({ data: [{ segment_index: 0 }], error: null })
    const segmentEqUser = vi.fn(() => ({ limit: segmentLimit }))
    const segmentEqMeeting = vi.fn(() => ({ eq: segmentEqUser }))
    const segmentSelect = vi.fn(() => ({ eq: segmentEqMeeting }))

    const updateEqUser = vi.fn().mockResolvedValue({ error: null })
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))
    const supabase = {
      from: vi.fn((table: string) => (
        table === 'meeting_transcript_segments'
          ? { select: segmentSelect }
          : { select: meetingSelect, update }
      )),
    }
    mockAuthenticateRequest.mockResolvedValue({
      supabase,
      user: { id: 'user-1' },
      authMode: 'bearer',
    })
    const request = new Request('http://localhost/api/meetings/meeting-1/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        finalize: true,
        generate_summary: true,
        generate_recommendations: true,
        client_will_process: true,
      }),
    })

    const response = await POST(request, { params: Promise.resolve({ meetingId: 'meeting-1' }) })

    expect(response.status).toBe(200)
    expect(segmentSelect).toHaveBeenCalledWith('segment_index')
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ transcript_status: 'ready' }))
    expect(mockProcessMeetingArtifacts).not.toHaveBeenCalled()
  })
})
