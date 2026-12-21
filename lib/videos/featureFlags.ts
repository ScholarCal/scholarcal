/**
 * Whether the video-summary surface is offered at all.
 *
 * YouTube summaries cannot currently complete: YouTube answers `timedtext` with
 * an empty 200 for every video, and refuses the extraction worker's datacenter
 * IP with a bot check. Zero summaries have ever succeeded in production.
 *
 * Rather than leave a navigation entry that leads to a feature which always
 * fails, the surface is hidden until a transcript source works. The pipeline
 * itself is untouched — `lib/meetings/transcript/` still has its provider chain,
 * and flipping this back on is the last step of restoring the feature, not a
 * rewrite.
 *
 * Defaults to off. Set NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES=true to show it.
 */
const TRUTHY = ['1', 'true', 'yes', 'on']

/**
 * The server-side gate for the video-summary API routes and the pricing rows.
 *
 * `FEATURE_VIDEO_SUMMARIES` wins when set, so the API can be switched on or off
 * with an environment change and no rebuild. Otherwise it follows
 * `NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES`, the flag the client navigation uses.
 * Both are read through the `env` object rather than literal
 * `process.env.NEXT_PUBLIC_*` expressions, which Next.js inlines at build time.
 */
export function isVideoSummariesEnabledOnServer(env: Record<string, string | undefined> = process.env): boolean {
  const serverValue = env.FEATURE_VIDEO_SUMMARIES?.trim()
  const value = serverValue || env.NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES?.trim() || 'false'
  return TRUTHY.includes(value.toLowerCase())
}

/** The 503 every video-summary write route answers while the feature is off. */
export const VIDEO_SUMMARIES_DISABLED_BODY = {
  error: 'Video summaries are not available right now.',
  code: 'FEATURE_DISABLED',
} as const

export function isVideoSummariesEnabled(): boolean {
  const value = process.env.NEXT_PUBLIC_FEATURE_VIDEO_SUMMARIES
    ?? process.env.FEATURE_VIDEO_SUMMARIES
    ?? 'false'
  return TRUTHY.includes(value.toLowerCase())
}
