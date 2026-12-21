import { createAdminClient } from '@/lib/supabase/admin'

export type AudioSegmentClaim = {
  outcome: 'claimed' | 'processing' | 'succeeded' | 'conflict'
  jobId: string
  reservationId: string | null
  transcript: string | null
  transcribeCode: string | null
  retryAfterSeconds: number | null
  idempotent: boolean
}

function objectValue(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('AUDIO_SEGMENT_JOB_INVALID_RESPONSE')
  }
  return value as Record<string, unknown>
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

export async function claimAudioSegmentJob(
  db: any,
  input: {
    meetingId: string
    segmentIndex: number
    audioSha256: string
    verifiedDurationSeconds: number
    units: number
    attemptToken: string
  },
): Promise<AudioSegmentClaim> {
  const { data, error } = await db.rpc('claim_meeting_audio_segment', {
    p_meeting_id: input.meetingId,
    p_segment_index: input.segmentIndex,
    p_audio_sha256: input.audioSha256,
    p_verified_duration_seconds: input.verifiedDurationSeconds,
    p_units: input.units,
    p_attempt_token: input.attemptToken,
  })
  if (error) throw new Error(`AUDIO_SEGMENT_CLAIM_FAILED:${error.message ?? 'unknown error'}`)

  const row = objectValue(data)
  const outcome = String(row.outcome ?? '')
  const jobId = nullableString(row.jobId)
  if (!jobId || !['claimed', 'processing', 'succeeded', 'conflict'].includes(outcome)) {
    throw new Error('AUDIO_SEGMENT_JOB_INVALID_RESPONSE')
  }
  const retryAfter = Number(row.retryAfterSeconds)
  return {
    outcome: outcome as AudioSegmentClaim['outcome'],
    jobId,
    reservationId: nullableString(row.reservationId),
    transcript: nullableString(row.transcript),
    transcribeCode: nullableString(row.transcribeCode),
    retryAfterSeconds: Number.isInteger(retryAfter) && retryAfter > 0 ? retryAfter : null,
    idempotent: row.idempotent === true,
  }
}

export async function attachAudioSegmentReservation(
  db: any,
  input: { jobId: string; attemptToken: string; reservationId: string },
): Promise<boolean> {
  const { data, error } = await db.rpc('attach_meeting_audio_segment_reservation', {
    p_job_id: input.jobId,
    p_attempt_token: input.attemptToken,
    p_reservation_id: input.reservationId,
  })
  if (error) throw new Error(`AUDIO_SEGMENT_RESERVATION_ATTACH_FAILED:${error.message ?? 'unknown error'}`)
  return objectValue(data).attached === true
}

export async function completeAudioSegmentJob(
  db: any,
  input: {
    jobId: string
    attemptToken: string
    transcript: string
    transcribeCode: string
  },
): Promise<boolean> {
  const { data, error } = await db.rpc('complete_meeting_audio_segment', {
    p_job_id: input.jobId,
    p_attempt_token: input.attemptToken,
    p_transcript_text: input.transcript || null,
    p_transcribe_code: input.transcribeCode,
  })
  if (error) throw new Error(`AUDIO_SEGMENT_COMPLETION_FAILED:${error.message ?? 'unknown error'}`)
  return objectValue(data).completed === true
}

/**
 * Atomically marks the attempt terminal and refunds its exact reservation.
 * The service-role RPC verifies the active attempt token before touching usage,
 * so a timed-out request cannot refund a successor's work.
 */
export async function settleAudioSegmentWithoutUsage(
  input: {
    userId: string
    jobId: string
    attemptToken: string
    reservationId: string | null
    terminalStatus: 'succeeded' | 'failed'
    reason: string
    transcribeCode?: string | null
  },
): Promise<{ settled: boolean; stale: boolean; refunded: boolean }> {
  const admin = createAdminClient() as any
  const { data, error } = await admin.rpc('settle_meeting_audio_segment_without_usage_for_user', {
    p_user_id: input.userId,
    p_job_id: input.jobId,
    p_attempt_token: input.attemptToken,
    p_reservation_id: input.reservationId,
    p_terminal_status: input.terminalStatus,
    p_reason: input.reason,
    p_transcribe_code: input.transcribeCode ?? null,
  })
  if (error) throw new Error(`AUDIO_SEGMENT_SETTLEMENT_FAILED:${error.message ?? 'unknown error'}`)
  const row = objectValue(data)
  return {
    settled: row.settled === true,
    stale: row.stale === true,
    refunded: row.refunded === true,
  }
}
