import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockProcessMeetingSummary = vi.fn()
const mockProcessMeetingRecommendations = vi.fn()
const mockProcessMeetingActionItems = vi.fn<(...args: any[]) => Promise<any[]>>()
const mockCreateFollowUpEvents = vi.fn<(...args: any[]) => Promise<any[]>>()
const mockTranscribeAudio = vi.fn()
const mockClaimMeetingArtifactJob = vi.fn()
const mockCompleteMeetingArtifactJob = vi.fn()
const mockFailMeetingArtifactJob = vi.fn()

vi.mock('./summary', () => ({
  processMeetingSummary: (...args: any[]) => mockProcessMeetingSummary(...args),
}))

vi.mock('./recommendations', () => ({
  processMeetingRecommendations: (...args: any[]) => mockProcessMeetingRecommendations(...args),
}))

vi.mock('./actionItems', () => ({
  processMeetingActionItems: (...args: any[]) => mockProcessMeetingActionItems(...args),
  createFollowUpEvents: (...args: any[]) => mockCreateFollowUpEvents(...args),
}))

vi.mock('./transcribe', () => ({
  transcribeAudio: (...args: any[]) => mockTranscribeAudio(...args),
}))

const mockRefreshKnowledgeIndexInBackground = vi.fn()
vi.mock('@/lib/knowledge/hooks', () => ({
  refreshKnowledgeIndexInBackground: (...args: any[]) => mockRefreshKnowledgeIndexInBackground(...args),
}))

vi.mock('./artifactJobs', () => ({
  claimMeetingArtifactJob: (...args: any[]) => mockClaimMeetingArtifactJob(...args),
  completeMeetingArtifactJob: (...args: any[]) => mockCompleteMeetingArtifactJob(...args),
  failMeetingArtifactJob: (...args: any[]) => mockFailMeetingArtifactJob(...args),
}))

import { processMeetingArtifacts } from './process'

beforeEach(() => {
  vi.resetAllMocks()
  mockProcessMeetingActionItems.mockResolvedValue([])
  mockCreateFollowUpEvents.mockResolvedValue([])
  mockClaimMeetingArtifactJob.mockImplementation(async ({ artifactKey }: { artifactKey: string }) => ({
    outcome: 'claimed',
    jobId: `job-${artifactKey}`,
    attemptToken: `token-${artifactKey}`,
    result: {},
    retryAfterSeconds: null,
  }))
  mockCompleteMeetingArtifactJob.mockResolvedValue(undefined)
  mockFailMeetingArtifactJob.mockResolvedValue(undefined)
})

function buildMockDb(
  meetingExists = true,
  storedActionItems: unknown[] = [],
  meetingOverrides: Record<string, unknown> = {},
) {
  const maybeSingle = vi.fn(() => Promise.resolve({
    data: meetingExists ? {
      id: 'm1',
      usage_reservation_id: 'meeting-reservation-1',
      recording_quota_exempt_reason: null,
      ...meetingOverrides,
    } : null,
    error: null,
  }))
  const selectEqUser = vi.fn(() => ({ maybeSingle }))
  const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
  const select = vi.fn(() => ({ eq: selectEqMeeting }))

  const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
  const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
  const update = vi.fn(() => ({ eq: updateEqMeeting }))

  const transcriptLimit = vi.fn(() => Promise.resolve({ data: [{ segment_index: 0 }], error: null }))
  const transcriptEqUser = vi.fn(() => ({ limit: transcriptLimit }))
  const transcriptEqMeeting = vi.fn(() => ({ eq: transcriptEqUser }))
  const transcriptSelect = vi.fn(() => ({ eq: transcriptEqMeeting }))

  const actionItemsEqUser = vi.fn(() => Promise.resolve({ data: storedActionItems, error: null }))
  const actionItemsEqMeeting = vi.fn(() => ({ eq: actionItemsEqUser }))
  const actionItemsSelect = vi.fn(() => ({ eq: actionItemsEqMeeting }))

  const from = vi.fn((table: string) => {
    if (table === 'meeting_sessions') {
      if (select.mock.calls.length === 0) return { select }
      return { update }
    }
    if (table === 'meeting_transcript_segments') return { select: transcriptSelect }
    if (table === 'meeting_action_items') return { select: actionItemsSelect }
    return {}
  })

  return { from, update }
}

describe('meetings/process.ts', () => {
  it('TC-MTG-PROC-01: runs processors and marks meeting completed', async () => {
    const { from, update } = buildMockDb()

    const result = await processMeetingArtifacts({
      db: { from } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: {},
    })

    expect(mockProcessMeetingSummary).toHaveBeenCalledTimes(1)
    expect(mockProcessMeetingRecommendations).toHaveBeenCalledTimes(1)
    expect(mockProcessMeetingActionItems).toHaveBeenCalledTimes(1)
    expect(mockCompleteMeetingArtifactJob).toHaveBeenCalledTimes(3)
    expect(update).toHaveBeenCalledWith({ status: 'completed' })
    expect(result.followUpEventsCreated).toBe(0)
    expect(result.outcome).toBe('processed')
    // KNW-004: the finished meeting is indexed for agent search, owner-scoped.
    expect(mockRefreshKnowledgeIndexInBackground).toHaveBeenCalledWith({ userId: 'u1' })
  })

  it('TC-MTG-PROC-02: marks meeting failed when processing throws', async () => {
    const { from, update } = buildMockDb()

    mockProcessMeetingSummary.mockRejectedValue(new Error('summary failed'))

    await expect(
      processMeetingArtifacts({
        db: { from } as any,
        meetingId: 'm1',
        userId: 'u1',
        options: {},
      }),
    ).rejects.toThrow('summary failed')

    expect(update).toHaveBeenCalledWith({ status: 'failed' })
    expect(mockRefreshKnowledgeIndexInBackground).not.toHaveBeenCalled()
    expect(mockFailMeetingArtifactJob).toHaveBeenCalledWith(expect.objectContaining({
      jobId: 'job-summary',
      attemptToken: 'token-summary',
    }))
  })

  it('TC-MTG-PROC-03: creates follow-up events when enabled and action items have due dates', async () => {
    const actionItems = [
      { task: 'Ship docs', owner_name: 'Alice', owner_email: null, due_at: '2026-03-20T00:00:00Z', deliverable: null, confidence: 0.9 },
    ]
    mockProcessMeetingActionItems.mockResolvedValue(actionItems)
    mockCreateFollowUpEvents.mockResolvedValue([{ success: true, eventId: 'e1' }] as any)

    const { from } = buildMockDb(true, actionItems)

    const result = await processMeetingArtifacts({
      db: { from } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: { create_follow_up_events: true },
    })

    expect(mockCreateFollowUpEvents).toHaveBeenCalledWith({ from } as any, 'u1', actionItems)
    expect(result.followUpEventsCreated).toBe(1)
  })

  it('TC-MTG-PROC-04: does not create follow-up events when disabled', async () => {
    mockProcessMeetingActionItems.mockResolvedValue([
      { task: 'Ship', owner_name: null, owner_email: null, due_at: '2026-03-20T00:00:00Z', deliverable: null, confidence: 0.9 },
    ] as any)

    const { from } = buildMockDb()

    const result = await processMeetingArtifacts({
      db: { from } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: { create_follow_up_events: false },
    })

    expect(mockCreateFollowUpEvents).not.toHaveBeenCalled()
    expect(result.followUpEventsCreated).toBe(0)
  })

  it('TC-MTG-PROC-05: transcribes audio when provided and no existing segments', async () => {
    mockTranscribeAudio.mockResolvedValue('Transcribed text line one\nLine two')

    const limitFn = vi.fn()
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValue({ data: [{ segment_index: 0 }], error: null })
    const segSelectEqUser = vi.fn(() => ({ limit: limitFn }))
    const segSelectEqMeeting = vi.fn(() => ({ eq: segSelectEqUser }))
    const segSelect = vi.fn(() => ({ eq: segSelectEqMeeting }))
    const upsert = vi.fn(() => Promise.resolve({ error: null }))

    const maybeSingle = vi.fn(() => Promise.resolve({
      data: {
        id: 'm1',
        usage_reservation_id: 'meeting-reservation-1',
        recording_quota_exempt_reason: null,
      },
      error: null,
    }))
    const selectEqUser = vi.fn(() => ({ maybeSingle }))
    const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
    const select = vi.fn(() => ({ eq: selectEqMeeting }))

    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))

    const from = vi.fn((table: string) => {
      if (table === 'meeting_sessions') {
        if (select.mock.calls.length === 0) return { select }
        return { update }
      }
      if (table === 'meeting_transcript_segments') return { select: segSelect, upsert }
      return {}
    })

    await processMeetingArtifacts({
      db: { from } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: { audioBuffer: Buffer.from('audio'), audioFilename: 'test.mp3' },
    })

    expect(mockTranscribeAudio).toHaveBeenCalledWith(Buffer.from('audio'), 'test.mp3')
    expect(upsert).toHaveBeenCalledTimes(2) // two lines
  })

  it('returns cached artifacts without repeating variable-cost processors', async () => {
    mockClaimMeetingArtifactJob.mockResolvedValue({
      outcome: 'succeeded',
      jobId: 'job-summary',
      attemptToken: 'unused-token',
      result: { style: 'briefing' },
      retryAfterSeconds: null,
    })
    const { from } = buildMockDb()

    const result = await processMeetingArtifacts({
      db: { from, rpc: vi.fn() } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: {
        generate_summary: true,
        generate_recommendations: false,
        extract_action_items: false,
      },
    })

    expect(result.outcome).toBe('cached')
    expect(mockProcessMeetingSummary).not.toHaveBeenCalled()
    expect(mockCompleteMeetingArtifactJob).not.toHaveBeenCalled()
  })

  it('returns in progress when another request owns the artifact lease', async () => {
    mockClaimMeetingArtifactJob.mockResolvedValue({
      outcome: 'processing',
      jobId: 'job-summary',
      attemptToken: 'unused-token',
      result: {},
      retryAfterSeconds: 17,
    })
    const { from } = buildMockDb()

    const result = await processMeetingArtifacts({
      db: { from, rpc: vi.fn() } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: {
        generate_summary: true,
        generate_recommendations: false,
        extract_action_items: false,
      },
    })

    expect(result).toMatchObject({ outcome: 'in_progress', retryAfterSeconds: 17 })
    expect(mockProcessMeetingSummary).not.toHaveBeenCalled()
    expect(mockCompleteMeetingArtifactJob).not.toHaveBeenCalled()
  })

  it('fails closed after the bounded retry count is exhausted', async () => {
    mockClaimMeetingArtifactJob.mockResolvedValue({
      outcome: 'exhausted',
      jobId: 'job-summary',
      attemptToken: 'unused-token',
      result: {},
      retryAfterSeconds: null,
    })
    const { from } = buildMockDb()

    await expect(processMeetingArtifacts({
      db: { from, rpc: vi.fn() } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: {
        generate_summary: true,
        generate_recommendations: false,
        extract_action_items: false,
      },
    })).rejects.toThrow('MEETING_ARTIFACT_RETRY_EXHAUSTED:summary')

    expect(mockProcessMeetingSummary).not.toHaveBeenCalled()
  })

  it('rejects an unrecorded completed container before any paid artifact claim', async () => {
    const { from } = buildMockDb(true, [], {
      usage_reservation_id: null,
      recording_quota_exempt_reason: null,
    })

    await expect(processMeetingArtifacts({
      db: { from } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: {},
    })).rejects.toThrow('MEETING_RECORDED_QUOTA_REQUIRED')

    expect(mockClaimMeetingArtifactJob).not.toHaveBeenCalled()
    expect(mockProcessMeetingSummary).not.toHaveBeenCalled()
  })

  it('allows the immutable service-created note import exemption', async () => {
    const { from } = buildMockDb(true, [], {
      usage_reservation_id: null,
      recording_quota_exempt_reason: 'note_import',
    })

    await expect(processMeetingArtifacts({
      db: { from } as any,
      meetingId: 'm1',
      userId: 'u1',
      options: {
        generate_summary: false,
        generate_recommendations: false,
        extract_action_items: false,
      },
    })).resolves.toMatchObject({ outcome: 'processed' })
  })
})
