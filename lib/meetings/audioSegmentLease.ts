/**
 * Protected Surface — MTG-003 (`docs/spec/meeting-capture-bots.md`),
 * acceptance `ACC-MTG-003`. Regression test: `lib/meetings/audioSegmentLease.test.ts`.
 *
 * Invariant: a transcription claim lease MUST NOT outlive the serverless
 * function that holds it.
 *
 * The audio route claims a segment job, transcribes inline, then settles it.
 * If the platform kills the request at its timeout, that attempt can never
 * settle its own job — the job is left `processing` until the lease expires.
 * The lease was 15 minutes while the function lives at most 60 seconds, so a
 * timed-out chunk was refused as "already being transcribed" for the next
 * fourteen-and-a-half minutes. Every retry path — the automatic one on stop and
 * the user's own "Retry save" — hit that refusal, which is why "Recording save
 * needs retry" was unrecoverable rather than merely annoying.
 *
 * A lease longer than the holder's maximum lifetime models a durable worker
 * that does not exist here. Sizing it to the function's ceiling plus a margin
 * keeps genuine concurrency serialized while letting a dead attempt be taken
 * over almost immediately.
 */

/**
 * Ceiling for the audio route's execution, in seconds. Must stay equal to the
 * `maxDuration` exported by `app/api/meetings/[meetingId]/audio/route.ts`.
 */
export const AUDIO_ROUTE_MAX_DURATION_SECONDS = 60

/**
 * Grace added on top of the function ceiling before another attempt may take
 * the job over. Covers the gap between the platform killing the request and the
 * retry arriving, without leaving the segment stranded.
 */
export const AUDIO_SEGMENT_LEASE_GRACE_SECONDS = 30

/** How long a transcription claim stays exclusive. */
export const AUDIO_SEGMENT_LEASE_SECONDS =
  AUDIO_ROUTE_MAX_DURATION_SECONDS + AUDIO_SEGMENT_LEASE_GRACE_SECONDS

/**
 * A lease is safe when a request that dies at its timeout becomes reclaimable
 * within a period a person will actually wait through.
 */
export function isLeaseSafeForFunctionTimeout(
  leaseSeconds: number,
  functionMaxDurationSeconds: number,
): boolean {
  if (!Number.isFinite(leaseSeconds) || leaseSeconds <= 0) return false
  // Must outlast the function, or two live attempts could transcribe the same
  // segment and bill the user twice.
  if (leaseSeconds <= functionMaxDurationSeconds) return false
  // Must not strand a dead attempt: at most double the function's lifetime.
  return leaseSeconds <= functionMaxDurationSeconds * 2
}

/**
 * How long a client should wait before retrying a refused claim.
 *
 * The server sends `Retry-After`; this bounds it so a bad or missing value
 * cannot turn a recoverable refusal into an apparent hang.
 */
export function retryDelayMs(retryAfterSeconds: unknown, attempt: number): number {
  const MIN_MS = 1_000
  const MAX_MS = AUDIO_SEGMENT_LEASE_SECONDS * 1_000
  const parsed = typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds)
    ? retryAfterSeconds * 1_000
    : null
  // Fall back to exponential backoff when the server said nothing usable.
  const base = parsed !== null && parsed > 0 ? parsed : MIN_MS * 2 ** Math.max(0, attempt)
  return Math.min(MAX_MS, Math.max(MIN_MS, Math.round(base)))
}
