import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MeetingError } from '@/lib/meetings/errors'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom }
const mockTranscribeAudio = vi.fn()
const mockInspectAudioDuration = vi.fn()
const mockIngestTranscriptChunk = vi.fn()
const mockReserveWeeklyFeatureUsage = vi.fn()
const mockClaimAudioSegmentJob = vi.fn()
const mockAttachAudioSegmentReservation = vi.fn()
const mockCompleteAudioSegmentJob = vi.fn()
const mockSettleAudioSegmentWithoutUsage = vi.fn()

vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: async () => {
    const { data, error } = await mockGetUser()
    return error || !data?.user ? null : { supabase: mockSupabase, user: data.user, authMode: 'cookie' }
  },
}))
vi.mock('@/lib/meetings/transcribe', () => ({ transcribeAudio: (...args: any[]) => mockTranscribeAudio(...args) }))
vi.mock('@/lib/meetings/audioDuration', () => ({ inspectAudioDuration: (...args: any[]) => mockInspectAudioDuration(...args) }))
vi.mock('@/lib/meetings/ingestion', () => ({ ingestTranscriptChunk: (...args: any[]) => mockIngestTranscriptChunk(...args) }))
vi.mock('@/lib/meetings/audioSegmentJobs', () => ({
  claimAudioSegmentJob: (...args: any[]) => mockClaimAudioSegmentJob(...args),
  attachAudioSegmentReservation: (...args: any[]) => mockAttachAudioSegmentReservation(...args),
  completeAudioSegmentJob: (...args: any[]) => mockCompleteAudioSegmentJob(...args),
  settleAudioSegmentWithoutUsage: (...args: any[]) => mockSettleAudioSegmentWithoutUsage(...args),
}))
vi.mock('@/lib/billing/weeklyEntitlements', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/billing/weeklyEntitlements')>()
  return {
    ...original,
    reserveWeeklyFeatureUsage: (...args: any[]) => mockReserveWeeklyFeatureUsage(...args),
  }
})

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockInspectAudioDuration.mockResolvedValue({ seconds: 60, billableMinutes: 1 })
  mockClaimAudioSegmentJob.mockResolvedValue({
    outcome: 'claimed',
    jobId: 'audio-job-1',
    reservationId: null,
    transcript: null,
    transcribeCode: null,
    retryAfterSeconds: null,
    idempotent: false,
  })
  mockAttachAudioSegmentReservation.mockResolvedValue(true)
  mockCompleteAudioSegmentJob.mockResolvedValue(true)
  mockSettleAudioSegmentWithoutUsage.mockResolvedValue({ settled: true, stale: false, refunded: true })
  mockReserveWeeklyFeatureUsage.mockResolvedValue({
    allowed: true,
    reservationId: 'reservation-1',
    feature: 'meetings_transcription',
    tier: 'free',
    limit: 30,
    used: 1,
    requested: 1,
    remaining: 29,
    weekStart: '2026-07-13T00:00:00.000Z',
    resetAt: '2026-07-20T00:00:00.000Z',
    idempotent: false,
  })
})

describe('POST /api/meetings/[meetingId]/audio', () => {
  it('TC-MTG-AUD-GATE-00: returns the shared weekly quota response when minutes are exhausted', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockReserveWeeklyFeatureUsage.mockResolvedValue({
      allowed: false,
      reservationId: null,
      feature: 'meetings_transcription',
      tier: 'free',
      limit: 30,
      used: 30,
      requested: 1,
      remaining: 0,
      weekStart: '2026-07-13T00:00:00.000Z',
      resetAt: '2026-07-20T00:00:00.000Z',
      idempotent: false,
    })

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', status: 'recording' }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })

    const fd = new FormData()
    fd.set('audio', new Blob(['x'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '0')

    const req = new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })
    const body = await res.json()

    expect(res.status).toBe(429)
    expect(body.code).toBe('USAGE_LIMIT_REACHED')
    expect(body.feature).toBe('meeting_transcription_minutes')
    expect(mockSettleAudioSegmentWithoutUsage).toHaveBeenCalledWith(expect.objectContaining({
      jobId: 'audio-job-1',
      reservationId: null,
      terminalStatus: 'failed',
      reason: 'transcription_quota_denied',
    }))
    expect(mockTranscribeAudio).not.toHaveBeenCalled()
  })

  it('TC-MTG-AUD-01: returns structured code when meeting is missing', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })

    const maybeSingle = vi.fn(() => Promise.resolve({ data: null, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select }
      return {}
    })

    const fd = new FormData()
    fd.set('audio', new Blob(['x'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '0')

    const req = new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })
    const body = await res.json()

    expect(res.status).toBe(404)
    expect(body.code).toBe('MEETING_NOT_FOUND')
  })

  it('meters parsed container duration instead of client-provided offsets', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockInspectAudioDuration.mockResolvedValue({ seconds: 61, billableMinutes: 2 })
    mockTranscribeAudio.mockResolvedValue('Verified transcript')
    mockIngestTranscriptChunk.mockResolvedValue(undefined)

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', status: 'recording' }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })

    const fd = new FormData()
    fd.set('audio', new Blob(['audio'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '4')
    fd.set('started_at_ms', '0')
    fd.set('ended_at_ms', '1000')

    const res = await POST(new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd }), {
      params: Promise.resolve({ meetingId: 'm1' }),
    })

    expect(res.status).toBe(200)
    expect(mockReserveWeeklyFeatureUsage).toHaveBeenCalledWith(
      mockSupabase,
      'meetings_transcription',
      expect.objectContaining({
        units: 2,
        idempotencyKey: 'meeting-audio:m1:4',
        metadata: expect.objectContaining({ verifiedDurationSeconds: 61 }),
      }),
    )
    expect(mockClaimAudioSegmentJob).toHaveBeenCalledWith(
      mockSupabase,
      expect.objectContaining({
        meetingId: 'm1',
        segmentIndex: 4,
        verifiedDurationSeconds: 61,
        units: 2,
        audioSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        attemptToken: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    )
  })

  it('TC-MTG-AUD-02: returns a retryable failure instead of discarding audio on a transcription outage', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', status: 'recording' }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))

    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') return { select }
      return {}
    })

    mockTranscribeAudio.mockRejectedValue(new MeetingError('TRANSCRIBE_NETWORK_ERROR', 'Whisper API network error'))

    const fd = new FormData()
    fd.set('audio', new Blob(['x'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '0')

    const req = new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd })
    const res = await POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })
    const body = await res.json()

    expect(res.status).toBe(502)
    expect(body.code).toBe('AUDIO_TRANSCRIBE_RETRYABLE')
    expect(body.transcribe_code).toBe('TRANSCRIBE_NETWORK_ERROR')
    expect(body.error).toContain('Whisper API network error')
    expect(mockSettleAudioSegmentWithoutUsage).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'u1',
      jobId: 'audio-job-1',
      reservationId: 'reservation-1',
      terminalStatus: 'failed',
      reason: 'transcription_transcribe_network_error',
    }))
  })

  it('TC-MTG-AUD-03: rejects audio after a meeting has completed', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', status: 'completed' }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })

    const fd = new FormData()
    fd.set('audio', new Blob(['audio'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '0')

    const res = await POST(new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd }), {
      params: Promise.resolve({ meetingId: 'm1' }),
    })
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('AUDIO_MEETING_NOT_ACTIVE')
  })

  it('TC-MTG-AUD-04: rejects reversed audio offsets', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const fd = new FormData()
    fd.set('audio', new Blob(['audio'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '0')
    fd.set('started_at_ms', '2000')
    fd.set('ended_at_ms', '1000')

    const res = await POST(new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd }), {
      params: Promise.resolve({ meetingId: 'm1' }),
    })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('AUDIO_INVALID_TIMESTAMPS')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('returns a completed segment without reserving or calling the transcription provider again', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockClaimAudioSegmentJob.mockResolvedValue({
      outcome: 'succeeded',
      jobId: 'audio-job-1',
      reservationId: 'reservation-1',
      transcript: 'Persisted transcript',
      transcribeCode: 'AUDIO_TRANSCRIBE_OK',
      retryAfterSeconds: null,
      idempotent: true,
    })
    mockIngestTranscriptChunk.mockResolvedValue(undefined)

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', status: 'recording' }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })

    const fd = new FormData()
    fd.set('audio', new Blob(['same audio'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '7')

    const res = await POST(new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd }), {
      params: Promise.resolve({ meetingId: 'm1' }),
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ code: 'AUDIO_TRANSCRIBE_OK', idempotent: true })
    expect(mockReserveWeeklyFeatureUsage).not.toHaveBeenCalled()
    expect(mockTranscribeAudio).not.toHaveBeenCalled()
    expect(mockIngestTranscriptChunk).toHaveBeenCalledWith(expect.objectContaining({
      meetingId: 'm1',
      segments: [expect.objectContaining({ segment_index: 7, text: 'Persisted transcript' })],
    }))
  })

  it('returns a retry response while the same audio segment claim is processing', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockClaimAudioSegmentJob.mockResolvedValue({
      outcome: 'processing',
      jobId: 'audio-job-1',
      reservationId: 'reservation-1',
      transcript: null,
      transcribeCode: null,
      retryAfterSeconds: 11,
      idempotent: true,
    })

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', status: 'recording' }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })

    const fd = new FormData()
    fd.set('audio', new Blob(['same audio'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '7')

    const res = await POST(new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd }), {
      params: Promise.resolve({ meetingId: 'm1' }),
    })

    expect(res.status).toBe(409)
    expect(res.headers.get('Retry-After')).toBe('11')
    expect(await res.json()).toMatchObject({ code: 'AUDIO_SEGMENT_IN_PROGRESS', retry_after_seconds: 11 })
    expect(mockReserveWeeklyFeatureUsage).not.toHaveBeenCalled()
    expect(mockTranscribeAudio).not.toHaveBeenCalled()
  })

  it('rejects reusing a segment index for different audio before quota or transcription', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    mockClaimAudioSegmentJob.mockResolvedValue({
      outcome: 'conflict',
      jobId: 'audio-job-1',
      reservationId: null,
      transcript: null,
      transcribeCode: null,
      retryAfterSeconds: null,
      idempotent: false,
    })

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', status: 'recording' }, error: null }))
    const eqUser = vi.fn(() => ({ maybeSingle }))
    const eqMeeting = vi.fn(() => ({ eq: eqUser }))
    const select = vi.fn(() => ({ eq: eqMeeting }))
    mockFrom.mockReturnValue({ select })

    const fd = new FormData()
    fd.set('audio', new Blob(['different audio'], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '7')

    const res = await POST(new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd }), {
      params: Promise.resolve({ meetingId: 'm1' }),
    })

    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('AUDIO_SEGMENT_INDEX_CONFLICT')
    expect(mockReserveWeeklyFeatureUsage).not.toHaveBeenCalled()
    expect(mockTranscribeAudio).not.toHaveBeenCalled()
  })
})
