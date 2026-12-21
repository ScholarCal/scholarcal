/**
 * The production `AudioChunkUploader`: one multipart POST per audio segment.
 *
 * Kept apart from `RecordingSession` so the lifecycle can be tested without a
 * network, and so the one piece of protocol knowledge — that a 409 means another
 * attempt still holds the segment's claim lease and this one should wait rather
 * than fail — lives in a single place.
 *
 * Related: MTG-003, `lib/meetings/audioSegmentLease.ts`.
 */

import type { AudioChunkUploader, AudioUploadResult, PendingAudioUpload } from './recordingSession'
import type { ChunkCaptions } from './live/captionCoverage'

/**
 * A failed attempt that the session may retry.
 *
 * `claimHeld` is what distinguishes "someone else is mid-transcription, wait"
 * from "this segment was rejected"; only the former is worth retrying.
 */
export class AudioUploadError extends Error {
  readonly claimHeld: boolean
  readonly retryAfterSeconds: number | null
  readonly status: number

  constructor(message: string, options: { claimHeld: boolean; retryAfterSeconds: number | null; status: number }) {
    super(message)
    this.name = 'AudioUploadError'
    this.claimHeld = options.claimHeld
    this.retryAfterSeconds = options.retryAfterSeconds
    this.status = options.status
  }
}

/**
 * 409s that no amount of waiting fixes: the meeting is no longer accepting
 * audio, or the index was used for different bytes. Retrying them only
 * delayed the Retry save prompt by the full lease back-off.
 */
const TERMINAL_CONFLICT_CODES = new Set(['AUDIO_MEETING_NOT_ACTIVE', 'AUDIO_SEGMENT_INDEX_CONFLICT'])

function fileExtensionFor(mimeType: string): string {
  if (mimeType.includes('ogg')) return 'ogg'
  if (mimeType.includes('mp4')) return 'm4a'
  return 'webm'
}

export type HttpAudioChunkUploaderOptions = {
  /**
   * Live captions covering this chunk (PERF-014). When present the server can
   * use them as the chunk's transcript instead of a second, batch pass.
   */
  captionsFor?: (task: PendingAudioUpload) => ChunkCaptions | null
}

export function httpAudioChunkUploader(
  fetchImpl: typeof fetch = fetch,
  options: HttpAudioChunkUploaderOptions = {},
): AudioChunkUploader {
  return {
    async upload(task: PendingAudioUpload): Promise<AudioUploadResult> {
      const formData = new FormData()
      // Rebuilt per attempt by the caller retrying: a FormData carrying a File
      // is not safely reusable once its body stream has been consumed.
      formData.set(
        'audio',
        new File([task.blob], `recording.${fileExtensionFor(task.mimeType)}`, { type: task.mimeType }),
      )
      formData.set('segment_index', String(task.segmentIndex))
      if (typeof task.peakInputLevel === 'number') {
        formData.set('peak_input_level', String(task.peakInputLevel))
      }
      formData.set('completed', String(task.completed))
      formData.set('started_at_ms', String(task.startedAtMs))
      formData.set('ended_at_ms', String(task.endedAtMs))
      let captions: ChunkCaptions | null = null
      try {
        captions = options.captionsFor?.(task) ?? null
      } catch {
        // Captions are an optimisation; the audio upload must never depend on them.
      }
      if (captions) formData.set('live_captions', JSON.stringify(captions))

      const response = await fetchImpl(`/api/meetings/${task.meetingId}/audio`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      })

      const payload = await response.json().catch(() => ({})) as {
        error?: string
        code?: string
        transcribed?: boolean
        retry_after_seconds?: number
      }

      console.info('[meetings.capture] audio upload settled', {
        meetingId: task.meetingId,
        segmentIndex: task.segmentIndex,
        bytes: task.blob.size,
        mimeType: task.mimeType,
        completed: task.completed,
        status: response.status,
        code: payload.code ?? null,
      })

      if (!response.ok) {
        const headerSeconds = Number(response.headers.get('Retry-After'))
        throw new AudioUploadError(payload.error ?? `Audio upload failed (${response.status})`, {
          claimHeld: response.status === 409 && !TERMINAL_CONFLICT_CODES.has(payload.code ?? ''),
          retryAfterSeconds: payload.retry_after_seconds
            ?? (Number.isFinite(headerSeconds) ? headerSeconds : null),
          status: response.status,
        })
      }

      return { transcribed: payload.transcribed }
    },
  }
}
