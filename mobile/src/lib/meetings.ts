import type { MeetingDetail, MeetingSummary } from '../types'
import { apiJson, postForm, postJson } from './api'
import {
  audioFileExtension,
  startChunkedAudioRecorder,
  type CaptureInterruptionHandlers,
  type ChunkedRecorder,
} from './audioRecorder'
import { startPcmTap, type PcmTap } from './pcmTap'
import { startLiveTranscript, type LiveTranscriptSession, type LiveTranscriptState } from './liveTranscript'
import { nativeCaptureAvailable, startNativeCapture, type NativeCapture } from './nativeMeetingRecorder'

// Long meetings easily exceed the server's per-upload size cap if recorded as
// one unbounded blob and sent at the very end (that segment is then rejected
// outright and the whole meeting silently never transcribes). Uploading in
// short segments as they're captured keeps every upload well under the cap
// and mirrors how the web meetings recorder already streams chunks.
//
// Previously 60 000 ms — the transcript only appeared after a full minute of
// audio was captured, uploaded, and Whisper-transcribed, which felt like a
// 60 s lag. 15 s keeps each chunk comfortably under the 4 MB cap (~180 KB at
// 96 kbps) while getting text on screen within ~20 s worst case.
const SEGMENT_INTERVAL_MS = 15_000

export type MeetingRecordingSession = {
  meetingId: string
  startedAtMs: number
  /** The web view's recorder. Null when the native recorder is capturing. */
  recorder: ChunkedRecorder | null
  /**
   * The iPhone's native recorder (MTG-027): it records and uploads by itself,
   * so capture survives the phone locking. When present, `recorder` is null
   * and the upload fields below stay unused.
   */
  native?: NativeCapture | null
  uploadChain: { current: Promise<void> }
  failedUploads: { current: PendingSegmentUpload[] }
  lastUploadError: { current: unknown }
  nextSegmentIndex: { current: number }
  nextSegmentStartMs: { current: number }
  /** Live transcription, when it could be started. Absent is normal. */
  liveTap?: PcmTap | null
  liveSocket?: LiveTranscriptSession | null
}

type PendingSegmentUpload = {
  blob: Blob
  completed: boolean
  segmentIndex: number
  startedAtMs: number
  endedAtMs: number
}

async function uploadSegment(session: MeetingRecordingSession, task: PendingSegmentUpload) {
  const mimeType = task.blob.type || 'audio/mp4'
  const formData = new FormData()
  formData.set('audio', new File([task.blob], `meeting-recording-${task.segmentIndex}.${audioFileExtension(mimeType)}`, { type: mimeType }))
  formData.set('segment_index', String(task.segmentIndex))
  formData.set('completed', task.completed ? 'true' : 'false')
  formData.set('started_at_ms', String(task.startedAtMs))
  formData.set('ended_at_ms', String(task.endedAtMs))
  await postForm(`/api/meetings/${session.meetingId}/audio`, formData)
}

function enqueueSegmentUpload(session: MeetingRecordingSession, blob: Blob, completed: boolean) {
  const segmentIndex = session.nextSegmentIndex.current
  session.nextSegmentIndex.current += 1
  const endedAtMs = Math.max(0, Math.round(Date.now() - session.startedAtMs))
  const task: PendingSegmentUpload = {
    blob,
    completed,
    segmentIndex,
    startedAtMs: session.nextSegmentStartMs.current,
    endedAtMs,
  }
  session.nextSegmentStartMs.current = endedAtMs
  session.uploadChain.current = session.uploadChain.current.then(async () => {
    try {
      await uploadSegment(session, task)
    } catch (cause) {
      // Keep the Blob reachable until finishMeetingRecording retries it. The
      // chain resolves so one transient failure does not suppress later audio.
      session.failedUploads.current.push(task)
      session.lastUploadError.current = cause
    }
  })
}

async function retryFailedUploads(session: MeetingRecordingSession) {
  let pending = session.failedUploads.current.splice(0)
  for (let attempt = 0; pending.length > 0 && attempt < 3; attempt += 1) {
    const stillFailed: PendingSegmentUpload[] = []
    for (const task of pending) {
      try {
        await uploadSegment(session, task)
      } catch (cause) {
        stillFailed.push(task)
        session.lastUploadError.current = cause
      }
    }
    pending = stillFailed
    if (pending.length > 0 && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)))
    }
  }
  session.failedUploads.current.push(...pending)
  if (pending.length > 0) {
    throw session.lastUploadError.current instanceof Error
      ? session.lastUploadError.current
      : new Error('Could not upload meeting audio. Please check your connection and try again.')
  }
}

/**
 * Starts a meeting on the server (which enforces the plan's weekly meeting
 * allowance) and begins microphone capture. Callers surface ApiError payloads
 * through parseUsageLimitPayload for the plan-limit notice.
 */
export async function startMeetingRecording(
  live?: {
    onTranscript: (state: LiveTranscriptState) => void
    onUnavailable?: (reason: string) => void
  },
  capture: CaptureInterruptionHandlers = {},
): Promise<MeetingRecordingSession> {
  const body = await postJson<{ data?: { meeting_id?: string } }>('/api/meetings/start', {
    title: `Meeting ${new Date().toLocaleString()}`,
    participants: [],
    source: 'manual',
    capture: { audio: true, screen: false, system_audio: false },
    context: { workspace: 'personal', tags: [] },
    consent: { user_confirmed_recording: true, disclaimer_version: 'v1' },
  })
  const meetingId = body.data?.meeting_id
  if (!meetingId) throw new Error('Meeting started but no meeting ID was returned.')

  const session: MeetingRecordingSession = {
    meetingId,
    startedAtMs: Date.now(),
    recorder: null,
    uploadChain: { current: Promise.resolve() },
    failedUploads: { current: [] },
    lastUploadError: { current: null },
    nextSegmentIndex: { current: 0 },
    nextSegmentStartMs: { current: 0 },
  }

  // On the iPhone, record natively so locking the phone does not stop the
  // meeting (MTG-027). If the native recorder cannot start, the web recorder
  // below still can, with the old limitation.
  if (nativeCaptureAvailable()) {
    try {
      session.native = await startNativeCapture(meetingId, capture)
      // Live captions need the web view's microphone, which the native
      // recorder now holds; the transcript arrives segment by segment instead.
      live?.onUnavailable?.('Live captions are off while recording in the background is on. The transcript updates every few seconds.')
      return session
    } catch (cause) {
      console.warn('[meetings] native capture unavailable, using the web recorder', cause)
      session.native = null
    }
  }

  const recorder = await startChunkedAudioRecorder(
    (blob) => enqueueSegmentUpload(session, blob, false),
    SEGMENT_INTERVAL_MS,
    {
      ...capture,
      onStreamReplaced: (next) => {
        capture.onStreamReplaced?.(next)
        void moveLiveTap(session, next)
      },
    },
  ).catch(async (cause) => {
    await postJson(`/api/meetings/${meetingId}/stop`, {
      finalize: false, generate_summary: false, generate_recommendations: false, client_will_process: true,
    }).catch(() => undefined)
    throw cause
  })
  session.recorder = recorder

  // Live transcription is attached after the recorder is safely running, and
  // every failure below is swallowed: the segments are the record, and a
  // problem streaming them live must never cost the user the meeting.
  if (live) {
    try {
      const socket = await startLiveTranscript({
        requestToken: async () => {
          const response = await postJson<{ token?: string }>('/api/meetings/transcribe-token', {})
          return response.token ?? null
        },
        onState: live.onTranscript,
        onUnavailable: live.onUnavailable,
      })
      if (socket) {
        session.liveSocket = socket
        session.liveTap = await startPcmTap(recorder.stream, (pcm) => socket.send(pcm))
        if (!session.liveTap) {
          // No audio graph: close the socket rather than leave it open and mute.
          socket.close()
          session.liveSocket = null
          live.onUnavailable?.('Live transcription is unavailable; the recording is still being saved.')
        }
      }
    } catch {
      live.onUnavailable?.('Live transcription is unavailable; the recording is still being saved.')
    }
  }

  return session
}

/**
 * After iOS took the microphone and it was reopened, the PCM tap is still
 * listening to the ended stream. Move it so live captions resume (MTG-024).
 */
export async function moveLiveTap(session: MeetingRecordingSession, stream: MediaStream): Promise<void> {
  const socket = session.liveSocket
  if (!socket) return
  const previous = session.liveTap
  session.liveTap = null
  await previous?.stop().catch(() => undefined)
  try {
    const tap = await startPcmTap(stream, (pcm) => socket.send(pcm))
    // Stopped or replaced while the tap was opening.
    if (session.liveSocket !== socket) {
      await tap?.stop().catch(() => undefined)
      return
    }
    session.liveTap = tap
  } catch {
    // Captions are optional; the segments still upload.
  }
}

/** Tears down live transcription. Safe to call when it never started. */
async function stopLiveTranscription(session: MeetingRecordingSession): Promise<void> {
  try { session.liveSocket?.close() } catch { /* already gone */ }
  session.liveSocket = null
  await session.liveTap?.stop().catch(() => undefined)
  session.liveTap = null
}

/** Stops capture, uploads the final audio segment, and kicks off transcription + insights. */
export async function finishMeetingRecording(session: MeetingRecordingSession): Promise<void> {
  // Closed first, and unconditionally: the upload below can fail and be
  // retried, and a socket left open through that would keep the microphone
  // graph alive and go on billing for audio nobody is listening to.
  await stopLiveTranscription(session)
  if (session.native) return finishNativeRecording(session, session.native)
  const finalSegment = await session.recorder?.stop() ?? null
  if (finalSegment && finalSegment.size > 0) {
    enqueueSegmentUpload(session, finalSegment, true)
  }
  // If there's no new audio since the last cycle, there's nothing left to
  // upload — /stop below (finalize: true) still wraps up the meeting.

  await session.uploadChain.current

  if (session.nextSegmentIndex.current === 0) {
    await cancelServerMeeting(session.meetingId)
    throw new Error('The device produced no meeting audio. Check microphone access and try again.')
  }

  // A failure here leaves the server session `recording` on purpose: the
  // caller keeps the session and its Blobs and offers Retry. Cancelling it
  // (as this once did) made every retry fail with AUDIO_MEETING_NOT_ACTIVE,
  // so one dropped upload on bad wifi cost the whole meeting (MTG-022).
  // Discarding is the user's explicit choice: discardMeetingRecording.
  await retryFailedUploads(session)
  await finalizeServerMeeting(session.meetingId)
}

async function cancelServerMeeting(meetingId: string) {
  await postJson(`/api/meetings/${meetingId}/stop`, {
    finalize: false, generate_summary: false, generate_recommendations: false, client_will_process: true,
  }).catch(() => undefined)
}

async function finalizeServerMeeting(meetingId: string) {
  await postJson(`/api/meetings/${meetingId}/stop`, {
    finalize: true,
    generate_summary: true,
    generate_recommendations: true,
    client_will_process: true,
  })
  void postJson(`/api/meetings/${meetingId}/process`, {
    generate_summary: true, generate_recommendations: true, extract_action_items: true,
  }).catch(() => undefined)
}

/**
 * The native half of finishMeetingRecording (MTG-027), with the same promise:
 * a save that did not complete stays retryable, and only Discard cancels it.
 * Pressing Retry calls this again; the plugin's stop is safe to repeat.
 */
async function finishNativeRecording(session: MeetingRecordingSession, native: NativeCapture): Promise<void> {
  let result = await native.stop()
  // One more round straight away covers an upload that was still in flight
  // when the first wait ended.
  if (result.failed > 0) result = await native.retryUploads()

  if (result.segments === 0) {
    await native.discard()
    await cancelServerMeeting(session.meetingId)
    throw new Error('The device produced no meeting audio. Check microphone access and try again.')
  }
  if (result.failed > 0) {
    const count = result.failed === 1 ? '1 part' : `${result.failed} parts`
    throw new Error(`${count} of the recording ${result.failed === 1 ? 'is' : 'are'} still on this iPhone. Check your connection and tap Retry.`)
  }

  await finalizeServerMeeting(session.meetingId)
  await native.discard()
}

/** Discards an in-progress recording without generating notes. */
export async function discardMeetingRecording(session: MeetingRecordingSession): Promise<void> {
  await stopLiveTranscription(session)
  await session.native?.discard().catch(() => undefined)
  await session.recorder?.stop().catch(() => null)
  await cancelServerMeeting(session.meetingId)
}

export type MeetingTranscriptSegment = {
  segment_index: number
  text: string
  speaker_label: string | null
  started_at_ms: number | null
  ended_at_ms: number | null
}

/**
 * The words captured so far.
 *
 * The server has always exposed these; nothing on mobile ever asked for them,
 * so a recording gave no sign it was hearing anything until the summary
 * arrived minutes later.
 */
export async function getMeetingTranscript(meetingId: string, afterIndex?: number): Promise<MeetingTranscriptSegment[]> {
  const query = afterIndex === undefined ? '' : `?after_index=${afterIndex}`
  const result = await apiJson<{ data?: MeetingTranscriptSegment[] }>(`/api/meetings/${meetingId}/transcript${query}`)
  return result.data ?? []
}

export async function listMeetings(): Promise<MeetingSummary[]> {
  const body = await apiJson<{ data?: MeetingSummary[] }>('/api/meetings?limit=50')
  return body.data ?? []
}

export async function getMeetingDetail(meetingId: string): Promise<MeetingDetail> {
  const body = await apiJson<{ data?: MeetingDetail }>(`/api/meetings/${encodeURIComponent(meetingId)}`)
  if (!body.data) throw new Error('Meeting not found.')
  return body.data
}
