/**
 * Where a YouTube transcript can come from.
 *
 * There used to be one way to get captions — YouTube's `timedtext` endpoint —
 * and the code called it directly. That endpoint now answers every request with
 * an empty body, and the yt-dlp worker behind it is refused with "Sign in to
 * confirm you're not a bot", so the feature failed with no usable explanation.
 *
 * Sourcing is therefore expressed as a chain of interchangeable providers. A
 * provider that stops working is replaced or reordered without any caller
 * changing, and a provider that declines says *why*, so the failure the user
 * sees names the real cause instead of a generic one.
 */

/** Why a source could not produce a transcript. Drives the message the user sees. */
export type DeclineReason =
  /** The video genuinely has no captions. Another source (speech-to-text) may still work. */
  | 'no_captions'
  /** YouTube refused us: bot check, or the deprecated empty response. Nothing to retry here. */
  | 'blocked'
  /** The video is private, removed, or region-locked. No source will help. */
  | 'unavailable'
  /** A transient transport failure. Worth retrying. */
  | 'network'
  /** The source is not configured in this environment (no key, no cookies). */
  | 'not_configured'

export type SourceOutcome =
  | { ok: true; transcript: string; language: string }
  | { ok: false; reason: DeclineReason; detail?: string }

export type VideoRef = { videoId: string; url: string }

/** One way of obtaining a transcript. Implementations must not throw for an expected decline. */
export interface TranscriptSource {
  /** Stable identifier, used in logs and in the diagnosis. */
  readonly id: string
  fetch(video: VideoRef): Promise<SourceOutcome>
}

/** What a source reported, kept for diagnosis after the whole chain declines. */
export type SourceAttempt = { id: string; reason: DeclineReason; detail?: string }
