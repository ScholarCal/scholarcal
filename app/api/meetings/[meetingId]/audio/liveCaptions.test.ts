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

function meetingRow() {
  const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1', status: 'recording' }, error: null }))
  const eqUser = vi.fn(() => ({ maybeSingle }))
  const eqMeeting = vi.fn(() => ({ eq: eqUser }))
  const select = vi.fn(() => ({ eq: eqMeeting }))
  mockFrom.mockImplementation((table: string) => (table === 'meeting_sessions' ? { select } : {}))
}

function upload(captions?: unknown, offsets: { start?: string; end?: string } = { start: '60000', end: '120000' }) {
  const fd = new FormData()
  fd.set('audio', new Blob(['x'.repeat(2000)], { type: 'audio/webm' }), 'chunk.webm')
  fd.set('segment_index', '1')
  if (offsets.start !== undefined) fd.set('started_at_ms', offsets.start)
  if (offsets.end !== undefined) fd.set('ended_at_ms', offsets.end)
  if (captions !== undefined) fd.set('live_captions', typeof captions === 'string' ? captions : JSON.stringify(captions))
  const req = new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd })
  return POST(req, { params: Promise.resolve({ meetingId: 'm1' }) })
}

const COVERED = {
  segments: [
    { text: 'We reviewed the thesis timeline.', startedAtMs: 58_000, endedAtMs: 80_000 },
    { text: 'The draft is due Friday.', startedAtMs: 81_000, endedAtMs: 104_000 },
    { text: 'Dataset access is pending.', startedAtMs: 105_000, endedAtMs: 119_000 },
  ],
  openPhraseStartedAtMs: null,
}

describe('POST /api/meetings/[meetingId]/audio — live caption reuse (PERF-014)', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    meetingRow()
    mockTranscribeAudio.mockResolvedValue('batch transcript text')
  })

  it('TC-PERF-014-R1: uses covering captions as the transcript and skips the batch pass', async () => {
    const res = await upload(COVERED)
    expect(res.status).toBe(200)
    expect(mockTranscribeAudio).not.toHaveBeenCalled()
    // Same metering and the same segment path as a batch transcript.
    expect(mockReserveWeeklyFeatureUsage).toHaveBeenCalledWith(expect.anything(), 'meetings_transcription', expect.objectContaining({ units: 1 }))
    expect(mockCompleteAudioSegmentJob).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      transcript: 'We reviewed the thesis timeline. The draft is due Friday. Dataset access is pending.',
    }))
    expect(mockIngestTranscriptChunk).toHaveBeenCalledWith(expect.objectContaining({
      segments: [expect.objectContaining({
        segment_index: 1,
        text: 'We reviewed the thesis timeline. The draft is due Friday. Dataset access is pending.',
        started_at_ms: 60_000,
        ended_at_ms: 120_000,
      })],
    }))
  })

  it('TC-PERF-014-R2: batch-transcribes a chunk with a caption gap of 30 s or more', async () => {
    await upload({ segments: [COVERED.segments[0]], openPhraseStartedAtMs: null })
    expect(mockTranscribeAudio).toHaveBeenCalledTimes(1)
    expect(mockIngestTranscriptChunk).toHaveBeenCalledWith(expect.objectContaining({
      segments: [expect.objectContaining({ text: 'batch transcript text' })],
    }))
  })

  it('TC-PERF-014-R3: batch-transcribes when no captions, malformed captions or no timestamps arrive', async () => {
    await upload()
    await upload('{not json')
    await upload(COVERED, {})
    expect(mockTranscribeAudio).toHaveBeenCalledTimes(3)
  })

  it('TC-PERF-014-R5: the final chunk is batch-transcribed even when captions cover it', async () => {
    const fd = new FormData()
    fd.set('audio', new Blob(['x'.repeat(2000)], { type: 'audio/webm' }), 'chunk.webm')
    fd.set('segment_index', '1')
    fd.set('completed', 'true')
    fd.set('started_at_ms', '60000')
    fd.set('ended_at_ms', '120000')
    fd.set('live_captions', JSON.stringify(COVERED))
    mockFrom.mockImplementation((table: string) => {
      if (table === 'meeting_sessions') {
        return {
          select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { id: 'm1', status: 'recording' }, error: null }) }) }) }),
          update: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: null }) }) }),
        }
      }
      return {}
    })
    await POST(new Request('http://localhost/api/meetings/m1/audio', { method: 'POST', body: fd }), { params: Promise.resolve({ meetingId: 'm1' }) })
    expect(mockTranscribeAudio).toHaveBeenCalledTimes(1)
  })

  it('TC-PERF-014-R4: MEETINGS_REUSE_LIVE_CAPTIONS=false restores the batch pass', async () => {
    vi.stubEnv('MEETINGS_REUSE_LIVE_CAPTIONS', 'false')
    await upload(COVERED)
    expect(mockTranscribeAudio).toHaveBeenCalledTimes(1)
  })
})
