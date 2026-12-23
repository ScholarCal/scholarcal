import { aiPermissionGate } from '@/lib/privacy/aiConsent'
import { CreditError, type CreditHold, reserveCredits } from '@/lib/credits/live'
import { NextResponse } from 'next/server'
import { createHash, randomUUID } from 'node:crypto'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { inspectAudioDuration } from '@/lib/meetings/audioDuration'
import {
  attachAudioSegmentReservation,
  claimAudioSegmentJob,
  completeAudioSegmentJob,
  settleAudioSegmentWithoutUsage,
} from '@/lib/meetings/audioSegmentJobs'
import { toMeetingError } from '@/lib/meetings/errors'
import { ingestTranscriptChunk } from '@/lib/meetings/ingestion'
import { transcribeAudio } from '@/lib/meetings/transcribe'
import {
  decideChunkTranscriptSource,
  parseChunkCaptions,
  reuseLiveCaptionsEnabled,
} from '@/lib/meetings/live/captionCoverage'
import {
  reserveWeeklyFeatureUsage,
  weeklyUsageLimitPayload,
} from '@/lib/billing/weeklyEntitlements'
import { createAdminClient } from '@/lib/supabase/admin'
import { meterMeetingTranscription } from '@/lib/credits/meterCheckpoints'

export const dynamic = 'force-dynamic'

// Whisper transcription runs inline in this request. Vercel's default
// function timeout is 10s, which a 60-second audio chunk regularly exceeds —
// the request 504s, the client cannot tell that from a network failure, and
// it surfaces as "Recording save needs retry" with the audio stranded in the
// tab. 60s is the Hobby-plan ceiling and needs no upgrade.
export const maxDuration = 60

// Vercel caps a serverless function's request body at 4.5 MB, on every plan —
// it is a platform limit, not a tier you can buy your way out of. A larger
// chunk is rejected at the edge before this handler runs, so the 16 MB this
// used to advertise was never actually accepted in production; it only made the
// failure look like a mystery. Kept just under the cap so an oversized chunk
// gets a clear error from us instead of an opaque 413.
const MAX_AUDIO_BYTES = 4 * 1024 * 1024
const MAX_RECORDING_OFFSET_MS = 12 * 60 * 60 * 1000

function optionalOffset(formData: FormData, key: string): number | undefined | null {
  const value = formData.get(key)
  if (value == null || String(value).trim() === '') return undefined
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > MAX_RECORDING_OFFSET_MS) return null
  return parsed
}

async function persistTranscriptOutcome(input: {
  db: any
  meetingId: string
  userId: string
  segmentIndex: number
  transcript: string | null
  completed: boolean
  startedAtMs?: number
  endedAtMs?: number
  /**
   * True when the audio transcribed cleanly and simply held no speech, as
   * opposed to something breaking. Without it this cannot tell a silent room
   * from a failure, and used to call both `failed`.
   */
  benignEmptyAudio?: boolean
}) {
  const {
    db,
    meetingId,
    userId,
    segmentIndex,
    transcript,
    completed,
    startedAtMs,
    endedAtMs,
  } = input

  if (transcript?.trim()) {
    await ingestTranscriptChunk({
      db,
      meetingId,
      userId,
      segments: [
        {
          segment_index: segmentIndex,
          text: transcript.trim(),
          started_at_ms: startedAtMs,
          ended_at_ms: endedAtMs,
          language_code: 'en',
          confidence: 0.7,
        },
      ],
      completed,
    })
    return
  }

  if (!completed) return
  const { data: segmentCheck, error: segmentError } = await db
    .from('meeting_transcript_segments')
    .select('segment_index')
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
    .limit(1)
  if (segmentError) throw new Error(segmentError.message ?? 'Could not finalize transcript state')

  // `empty` is terminal like `ready` and `failed` but is not an error, and
  // migration 20260814150000 added it for exactly this case. It reclassified the
  // history and this line was left writing `failed`, so a recording with no
  // speech still settled as broken — and because the stop route trusts an
  // existing `failed` and skips its own (correct) classification, the mistake
  // stuck. A user then sees "failed" beside a Reprocess button that can only
  // ever produce the same empty result.
  const finalStatus = segmentCheck?.length
    ? 'ready'
    : input.benignEmptyAudio ? 'empty' : 'failed'

  const { error: updateError } = await db
    .from('meeting_sessions')
    .update({ transcript_status: finalStatus })
    .eq('id', meetingId)
    .eq('user_id', userId)
  if (updateError) throw new Error(updateError.message ?? 'Could not finalize transcript state')
}

export async function POST(request: Request, { params }: { params: Promise<{ meetingId: string }> }) {
  let hold: CreditHold | null = null
  const { meetingId } = await params
  try {
    const auth = await authenticateRequest(request)
    if (!auth) {
      return NextResponse.json({ error: 'Unauthorized', code: 'AUDIO_UNAUTHORIZED' }, { status: 401 })
    }
    const { supabase, user } = auth
    const aiDenied = await aiPermissionGate(user.id)
    if (aiDenied) return aiDenied

    const db = supabase as any
    const formData = await request.formData()
    const file = formData.get('audio')
    const hasArrayBuffer = !!file && typeof (file as { arrayBuffer?: unknown }).arrayBuffer === 'function'
    if (!hasArrayBuffer) {
      return NextResponse.json({ error: 'Missing audio file', code: 'AUDIO_MISSING_FILE' }, { status: 400 })
    }

    const segmentIndexRaw = String(formData.get('segment_index') ?? '')
    const segmentIndex = Number.parseInt(segmentIndexRaw, 10)
    if (!Number.isFinite(segmentIndex) || segmentIndex < 0 || segmentIndex > 100_000) {
      return NextResponse.json({ error: 'Invalid segment_index', code: 'AUDIO_INVALID_SEGMENT_INDEX' }, { status: 400 })
    }

    const completed = String(formData.get('completed') ?? 'false').toLowerCase() === 'true'
    const startedAtMs = optionalOffset(formData, 'started_at_ms')
    const endedAtMs = optionalOffset(formData, 'ended_at_ms')
    if (startedAtMs === null || endedAtMs === null || (
      startedAtMs !== undefined && endedAtMs !== undefined && endedAtMs < startedAtMs
    )) {
      return NextResponse.json({ error: 'Invalid audio timestamps', code: 'AUDIO_INVALID_TIMESTAMPS' }, { status: 400 })
    }

    const { data: meeting, error: meetingError } = await db
      .from('meeting_sessions')
      .select('id,status')
      .eq('id', meetingId)
      .eq('user_id', user.id)
      .maybeSingle()

    if (meetingError) return NextResponse.json({ error: meetingError.message, code: 'MEETING_LOOKUP_FAILED' }, { status: 500 })
    if (!meeting) return NextResponse.json({ error: 'Meeting not found', code: 'MEETING_NOT_FOUND' }, { status: 404 })
    if (meeting.status !== 'recording' && meeting.status !== 'processing') {
      return NextResponse.json({ error: 'Meeting is not accepting audio', code: 'AUDIO_MEETING_NOT_ACTIVE' }, { status: 409 })
    }

    const upload = file as Blob & { name?: string }
    if (upload.size === 0) {
      return NextResponse.json({ error: 'Audio segment is empty', code: 'AUDIO_EMPTY_FILE' }, { status: 400 })
    }
    if (upload.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: 'Audio segment is too large', code: 'AUDIO_FILE_TOO_LARGE' }, { status: 413 })
    }
    const arrayBuffer = await upload.arrayBuffer()
    const audioBuffer = Buffer.from(arrayBuffer)
    const inspectedDuration = await inspectAudioDuration(audioBuffer, upload.type)
    const transcriptionMinutes = inspectedDuration.billableMinutes
    const audioSha256 = createHash('sha256').update(audioBuffer).digest('hex')
    const attemptToken = randomUUID()
    const peakRaw = formData.get('peak_input_level')
    const peakParsed = peakRaw == null ? NaN : Number(peakRaw)
    const peakInputLevel = Number.isInteger(peakParsed) && peakParsed >= 0 && peakParsed <= 255
      ? peakParsed
      : null

    const claim = await claimAudioSegmentJob(db, {
      meetingId,
      segmentIndex,
      audioSha256,
      verifiedDurationSeconds: inspectedDuration.seconds,
      units: transcriptionMinutes,
      attemptToken,
    })

    // Record how loud the capture actually was. `verifiedDurationSeconds` proves
    // a chunk held audio and says nothing about whether that audio had sound in
    // it — a microphone the OS has not granted the browser still yields a valid,
    // correctly-timed, entirely silent stream. Written separately from the claim
    // RPC so the claim's signature stays unchanged.
    //
    // Wrapped because this is diagnostics and the recording is not: no failure
    // here, including a client that cannot perform this write at all, may cost
    // the user their audio.
    if (claim.jobId) {
      try {
        // Service role, because `meeting_audio_segment_jobs` carries only a
        // SELECT policy — its rows are written by the SECURITY DEFINER claim RPC,
        // so a user-scoped update is silently refused by RLS. That is exactly
        // what happened on the first attempt at this: both columns came back
        // null and the warning went to a log nobody was reading.
        await (createAdminClient() as any)
          .from('meeting_audio_segment_jobs')
          .update({
            ...(peakInputLevel !== null ? { peak_input_level: peakInputLevel } : {}),
            audio_bytes: audioBuffer.length,
          })
          .eq('id', claim.jobId)
          .eq('user_id', user.id)
      } catch (levelError) {
        console.warn('[meetings.audio] could not record input level', {
          meetingId, segmentIndex, error: levelError,
        })
      }
    }

    if (claim.outcome === 'conflict') {
      return NextResponse.json({
        error: 'This segment index was already used for different audio',
        code: 'AUDIO_SEGMENT_INDEX_CONFLICT',
      }, { status: 409 })
    }
    if (claim.outcome === 'processing') {
      return NextResponse.json({
        error: 'This audio segment is already being transcribed',
        code: 'AUDIO_SEGMENT_IN_PROGRESS',
        retry_after_seconds: claim.retryAfterSeconds ?? 3,
      }, {
        status: 409,
        headers: { 'Retry-After': String(claim.retryAfterSeconds ?? 3) },
      })
    }
    if (claim.outcome === 'succeeded') {
      await persistTranscriptOutcome({
        db,
        meetingId,
        userId: user.id,
        segmentIndex,
        transcript: claim.transcript,
        completed,
        startedAtMs,
        endedAtMs,
        // A replayed claim that produced no text did so benignly; the work
        // already succeeded once.
        benignEmptyAudio: true,
      })
      return NextResponse.json({
        success: true,
        code: claim.transcript ? 'AUDIO_TRANSCRIBE_OK' : 'AUDIO_TRANSCRIBE_EMPTY',
        transcribed: Boolean(claim.transcript),
        idempotent: true,
      })
    }

    let reservationId: string | null = null
    try {
      // A reclaimed weekly attempt keeps its original billing path.
      hold = claim.reservationId ? null : await reserveCredits({
        userId: user.id, kind: 'meeting_transcription', key: meetingId + ':' + segmentIndex,
        recording: meetingId, seconds: inspectedDuration.seconds, units: transcriptionMinutes,
      })
    } catch (error) {
      await settleAudioSegmentWithoutUsage({
        userId: user.id, jobId: claim.jobId, attemptToken, reservationId: null,
        terminalStatus: 'failed', reason: 'credit_reservation_failed',
      })
      throw error
    }
    if (!hold) {
      const quota = await reserveWeeklyFeatureUsage(db, 'meetings_transcription', {
        units: transcriptionMinutes,
        idempotencyKey: `meeting-audio:${meetingId}:${segmentIndex}`,
        metadata: {
          meetingId,
          segmentIndex,
          startedAtMs: startedAtMs ?? null,
          endedAtMs: endedAtMs ?? null,
          verifiedDurationSeconds: inspectedDuration.seconds,
        },
      })
      if (!quota.allowed) {
        await settleAudioSegmentWithoutUsage({
          userId: user.id,
          jobId: claim.jobId,
          attemptToken,
          reservationId: null,
          terminalStatus: 'failed',
          reason: 'transcription_quota_denied',
        })
        return NextResponse.json(weeklyUsageLimitPayload(quota), { status: 429 })
      }
      reservationId = quota.reservationId!

      const attached = await attachAudioSegmentReservation(db, {
        jobId: claim.jobId,
        attemptToken,
        reservationId,
      })
      if (!attached) {
        await settleAudioSegmentWithoutUsage({
          userId: user.id,
          jobId: claim.jobId,
          attemptToken,
          reservationId,
          terminalStatus: 'failed',
          reason: 'transcription_reservation_attach_failed',
        })
        return NextResponse.json({
          error: 'This audio segment attempt is no longer active',
          code: 'AUDIO_SEGMENT_ATTEMPT_STALE',
        }, { status: 409 })
      }
    }

    let transcript: string | null = null
    let transcribeError: string | null = null
    let transcribeCode: string | null = null

    // PERF-014: when live captions covered this chunk, they are its transcript
    // and the batch pass is skipped. Anything uncovered — no captions, a
    // dropped socket, unfinalized text, a gap of 30 s or more, or the
    // recording's final chunk — is batch-transcribed as before.
    // The weekly minutes were reserved above either way: the allowance counts
    // recorded minutes, not which transcriber produced the text.
    const transcriptSource = decideChunkTranscriptSource({
      chunk: { startedAtMs, endedAtMs },
      captions: parseChunkCaptions(formData.get('live_captions')),
      enabled: reuseLiveCaptionsEnabled(),
      final: completed,
    })
    console.info('[meetings.audio] transcript source', {
      meetingId,
      segmentIndex,
      source: transcriptSource.source,
      reason: transcriptSource.source === 'batch' ? transcriptSource.reason : null,
      longestGapMs: transcriptSource.longestGapMs,
    })

    try {
      transcript = transcriptSource.source === 'live_captions'
        ? transcriptSource.text
        : await transcribeAudio(audioBuffer, upload.name || 'chunk.webm')
    } catch (err) {
      const failure = toMeetingError(err, 'TRANSCRIBE_FAILED')
      transcribeError = failure.message
      transcribeCode = failure.code
      console.error('[meetings.audio] transcription failed for chunk', {
        meetingId, segmentIndex, error: transcribeError, audioBytes: audioBuffer.length,
      })
    }

    const transcribed = !!transcript?.trim()

    const benignEmptyAudio = transcribeCode === 'TRANSCRIBE_AUDIO_TOO_SHORT'
      || transcribeCode === 'TRANSCRIBE_EMPTY_RESULT'
    if (!transcribed) {
      const settlement = await settleAudioSegmentWithoutUsage({
        userId: user.id,
        jobId: claim.jobId,
        attemptToken,
        reservationId,
        terminalStatus: benignEmptyAudio || !transcribeCode ? 'succeeded' : 'failed',
        reason: transcribeCode
          ? `transcription_${transcribeCode.toLowerCase()}`
          : 'transcription_empty_result',
        transcribeCode,
      })
      if (!settlement.settled) {
        return NextResponse.json({
          error: 'This audio segment attempt is no longer active',
          code: 'AUDIO_SEGMENT_ATTEMPT_STALE',
        }, { status: 409 })
      }
    }
    if (!transcribed && transcribeCode && !benignEmptyAudio) {
      const status = transcribeCode === 'TRANSCRIBE_MISSING_API_KEY' ? 503 : 502
      return NextResponse.json({
        error: transcribeError,
        code: 'AUDIO_TRANSCRIBE_RETRYABLE',
        transcribe_code: transcribeCode,
      }, { status })
    }

    if (transcribed) {
      if (hold) {
        await hold.settle(null, { job: claim.jobId, token: attemptToken, text: transcript!.trim() })
      }
      const completedJob = hold || await completeAudioSegmentJob(db, {
        jobId: claim.jobId,
        attemptToken,
        transcript: transcript!.trim(),
        transcribeCode: 'AUDIO_TRANSCRIBE_OK',
      })
      if (!completedJob) {
        return NextResponse.json({
          error: 'This audio segment attempt is no longer active',
          code: 'AUDIO_SEGMENT_ATTEMPT_STALE',
        }, { status: 409 })
      }
      await persistTranscriptOutcome({
        db,
        meetingId,
        userId: user.id,
        segmentIndex,
        transcript,
        completed,
        startedAtMs,
        endedAtMs,
        benignEmptyAudio,
      })
    } else {
      await persistTranscriptOutcome({
        db,
        meetingId,
        userId: user.id,
        segmentIndex,
        transcript: null,
        completed,
        startedAtMs,
        endedAtMs,
        benignEmptyAudio,
      })
    }

    // CRD-001 shadow meter: recompute this recording's would-be credits from
    // its settled chunks (rounded once per recording). Runs after the response.
    if (!hold) meterMeetingTranscription({ userId: user.id, meetingId, authMode: auth.authMode })

    return NextResponse.json({
      success: true,
      code: transcribed ? 'AUDIO_TRANSCRIBE_OK' : 'AUDIO_TRANSCRIBE_EMPTY',
      transcribed,
      ...(transcribeError ? { warning: transcribeError } : {}),
      ...(transcribeCode ? { transcribe_code: transcribeCode } : {}),
    })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    const meetingError = toMeetingError(error)
    console.error('[meetings.audio.error]', {
      meetingId,
      code: meetingError.code,
      error: meetingError.message,
      details: meetingError.details,
    })

    const isClientIssue = meetingError.code.startsWith('AUDIO_') || meetingError.code.startsWith('MEETING_')
    const status = isClientIssue ? 400 : 500

    return NextResponse.json(
      {
        error: meetingError.message,
        code: meetingError.code,
        details: meetingError.details ?? null,
      },
      { status },
    )
  } finally {
    await hold?.release()
  }
}
