/**
 * Asks each transcript source in turn and, when they all decline, raises one
 * error that names the real reason.
 */

import { MeetingError } from '../errors'
import { diagnoseTranscriptFailure } from './diagnosis'
import type { SourceAttempt, TranscriptSource, VideoRef } from './types'

export type ResolvedTranscript = {
  transcript: string
  language: string
  /** Which source produced it, so the failure mode is visible in logs. */
  sourceId: string
}

export class TranscriptResolver {
  constructor(private readonly sources: readonly TranscriptSource[]) {}

  async resolve(video: VideoRef): Promise<ResolvedTranscript> {
    const attempts: SourceAttempt[] = []

    for (const source of this.sources) {
      // One broken source must not take the chain down with it.
      const outcome = await source.fetch(video).catch((error: unknown) => ({
        ok: false as const,
        reason: 'network' as const,
        detail: error instanceof Error ? error.message : String(error),
      }))

      if (outcome.ok) {
        return { transcript: outcome.transcript, language: outcome.language, sourceId: source.id }
      }
      attempts.push({ id: source.id, reason: outcome.reason, detail: outcome.detail })

      // Nothing downstream can recover a video that is gone.
      if (outcome.reason === 'unavailable') break
    }

    const diagnosis = diagnoseTranscriptFailure(attempts)
    throw new MeetingError(diagnosis.code, diagnosis.message, {
      videoId: video.videoId,
      retryableByWorker: diagnosis.retryableByWorker,
      attempts,
    })
  }
}
