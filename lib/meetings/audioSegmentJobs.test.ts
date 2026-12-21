import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAdminRpc = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc: mockAdminRpc }),
}))

import {
  attachAudioSegmentReservation,
  claimAudioSegmentJob,
  completeAudioSegmentJob,
  settleAudioSegmentWithoutUsage,
} from './audioSegmentJobs'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('durable meeting audio segment jobs', () => {
  it('claims a digest-bound leased attempt through the authenticated RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: {
        outcome: 'claimed',
        jobId: 'job-1',
        reservationId: null,
        leaseExpiresAt: '2026-07-15T06:30:00.000Z',
        idempotent: false,
      },
      error: null,
    })

    await expect(claimAudioSegmentJob({ rpc }, {
      meetingId: 'meeting-1',
      segmentIndex: 3,
      audioSha256: 'a'.repeat(64),
      verifiedDurationSeconds: 61,
      units: 2,
      attemptToken: 'attempt-1',
    })).resolves.toMatchObject({ outcome: 'claimed', jobId: 'job-1', idempotent: false })

    expect(rpc).toHaveBeenCalledWith('claim_meeting_audio_segment', {
      p_meeting_id: 'meeting-1',
      p_segment_index: 3,
      p_audio_sha256: 'a'.repeat(64),
      p_verified_duration_seconds: 61,
      p_units: 2,
      p_attempt_token: 'attempt-1',
    })
  })

  it('surfaces processing and completed claims without inventing another attempt', async () => {
    const processingRpc = vi.fn().mockResolvedValue({
      data: {
        outcome: 'processing',
        jobId: 'job-1',
        reservationId: 'reservation-1',
        retryAfterSeconds: 12,
        idempotent: true,
      },
      error: null,
    })
    await expect(claimAudioSegmentJob({ rpc: processingRpc }, {
      meetingId: 'meeting-1',
      segmentIndex: 0,
      audioSha256: 'b'.repeat(64),
      verifiedDurationSeconds: 60,
      units: 1,
      attemptToken: 'attempt-2',
    })).resolves.toMatchObject({ outcome: 'processing', retryAfterSeconds: 12 })

    const succeededRpc = vi.fn().mockResolvedValue({
      data: {
        outcome: 'succeeded',
        jobId: 'job-1',
        reservationId: 'reservation-1',
        transcript: 'Already paid for and persisted',
        transcribeCode: 'AUDIO_TRANSCRIBE_OK',
        idempotent: true,
      },
      error: null,
    })
    await expect(claimAudioSegmentJob({ rpc: succeededRpc }, {
      meetingId: 'meeting-1',
      segmentIndex: 0,
      audioSha256: 'b'.repeat(64),
      verifiedDurationSeconds: 60,
      units: 1,
      attemptToken: 'attempt-3',
    })).resolves.toMatchObject({
      outcome: 'succeeded',
      transcript: 'Already paid for and persisted',
      idempotent: true,
    })
  })

  it('binds and completes only with the active attempt token', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: { attached: true }, error: null })
      .mockResolvedValueOnce({ data: { completed: true }, error: null })

    await expect(attachAudioSegmentReservation({ rpc }, {
      jobId: 'job-1',
      attemptToken: 'attempt-1',
      reservationId: 'reservation-1',
    })).resolves.toBe(true)
    await expect(completeAudioSegmentJob({ rpc }, {
      jobId: 'job-1',
      attemptToken: 'attempt-1',
      transcript: 'Transcript',
      transcribeCode: 'AUDIO_TRANSCRIBE_OK',
    })).resolves.toBe(true)
  })

  it('uses the service-role settlement RPC to atomically verify ownership and refund', async () => {
    mockAdminRpc.mockResolvedValue({
      data: { settled: true, stale: false, refunded: true },
      error: null,
    })

    await expect(settleAudioSegmentWithoutUsage({
      userId: 'user-1',
      jobId: 'job-1',
      attemptToken: 'attempt-1',
      reservationId: 'reservation-1',
      terminalStatus: 'failed',
      reason: 'transcription_network_error',
      transcribeCode: 'TRANSCRIBE_NETWORK_ERROR',
    })).resolves.toEqual({ settled: true, stale: false, refunded: true })

    expect(mockAdminRpc).toHaveBeenCalledWith(
      'settle_meeting_audio_segment_without_usage_for_user',
      expect.objectContaining({
        p_user_id: 'user-1',
        p_job_id: 'job-1',
        p_attempt_token: 'attempt-1',
        p_reservation_id: 'reservation-1',
        p_terminal_status: 'failed',
      }),
    )
  })
})
