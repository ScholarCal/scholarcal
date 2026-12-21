/**
 * Turns "every source declined" into one honest answer.
 *
 * Kept pure and separate from the sources themselves so the message a user
 * reads is decided by logic that can be tested without a network, and so a new
 * source cannot quietly change what an old failure says.
 */

import type { DeclineReason, SourceAttempt } from './types'

export type TranscriptFailureCode =
  | 'YOUTUBE_TRANSCRIPT_UNAVAILABLE'
  | 'YOUTUBE_TRANSCRIPT_BLOCKED'
  | 'YOUTUBE_VIDEO_UNAVAILABLE'
  | 'YOUTUBE_TRANSCRIPT_NETWORK'

export type TranscriptDiagnosis = {
  code: TranscriptFailureCode
  message: string
  /** Whether queueing the worker could still succeed where this request could not. */
  retryableByWorker: boolean
}

/**
 * Most severe first: a removed video beats a bot check, which beats a video
 * that simply has no captions. The worst thing that happened is the thing
 * worth telling the user about.
 */
const PRECEDENCE: DeclineReason[] = ['unavailable', 'blocked', 'network', 'no_captions', 'not_configured']

const DIAGNOSES: Record<DeclineReason, TranscriptDiagnosis> = {
  unavailable: {
    code: 'YOUTUBE_VIDEO_UNAVAILABLE',
    message: 'That video is private, removed, or not available in this region.',
    retryableByWorker: false,
  },
  blocked: {
    code: 'YOUTUBE_TRANSCRIPT_BLOCKED',
    message: 'YouTube is currently blocking automated transcript access for this video.',
    // The worker can carry credentials this request does not, so it may still win.
    retryableByWorker: true,
  },
  network: {
    code: 'YOUTUBE_TRANSCRIPT_NETWORK',
    message: 'Could not reach YouTube to read the captions. Try again in a moment.',
    retryableByWorker: true,
  },
  no_captions: {
    code: 'YOUTUBE_TRANSCRIPT_UNAVAILABLE',
    message: 'That video has no captions, so it needs to be transcribed from its audio.',
    retryableByWorker: true,
  },
  not_configured: {
    code: 'YOUTUBE_TRANSCRIPT_UNAVAILABLE',
    message: 'No transcript source is configured for YouTube videos.',
    retryableByWorker: true,
  },
}

/**
 * Whether queueing the worker is worth doing for this failure.
 *
 * Reads the resolver's own verdict when there is one, and otherwise falls back
 * to the code — so an error raised somewhere that predates the resolver still
 * routes the way it always did.
 */
export function isWorkerRetryable(error: { code: string; details?: Record<string, unknown> }): boolean {
  const verdict = error.details?.retryableByWorker
  if (typeof verdict === 'boolean') return verdict
  return error.code === 'YOUTUBE_TRANSCRIPT_UNAVAILABLE'
}

export function diagnoseTranscriptFailure(attempts: readonly SourceAttempt[]): TranscriptDiagnosis {
  if (attempts.length === 0) return DIAGNOSES.not_configured
  const worst = PRECEDENCE.find((reason) => attempts.some((attempt) => attempt.reason === reason))
  return DIAGNOSES[worst ?? 'no_captions']
}
