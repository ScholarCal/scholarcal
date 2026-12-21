/**
 * One Supadata request per captionless video (MTG-015).
 *
 * Supadata bills every request, including the 206 that says a video has no
 * captions. A captionless single video used to be asked twice: once by the
 * summary route before it queued the worker, and again by the worker's captions
 * route. Now whoever hears "no captions" from Supadata first writes it to the
 * queue item's `ingestion_method` (a marker that settling the item overwrites
 * with the real method), and the captions route replays that answer instead of
 * paying for it again. The same marker stops a re-claimed item (expired lease)
 * from asking a second time.
 */

import { defaultTranscriptSources } from './sources'
import type { SourceOutcome, TranscriptSource } from './types'

/** Value of `youtube_summary_job_items.ingestion_method` while Supadata's "no captions" stands. */
export const SUPADATA_NO_CAPTIONS_MARKER = 'supadata_no_captions'

/** Whether a resolver failure includes Supadata answering "this video has no captions". */
export function supadataReportedNoCaptions(error: { details?: Record<string, unknown> }): boolean {
  const attempts = error.details?.attempts
  return Array.isArray(attempts) && attempts.some((attempt) =>
    Boolean(attempt) && attempt.id === 'supadata' && attempt.reason === 'no_captions')
}

/** Stands in for Supadata, repeating the answer it already gave for this item. */
class RecordedSupadataNoCaptions implements TranscriptSource {
  readonly id = 'supadata'

  async fetch(): Promise<SourceOutcome> {
    return { ok: false, reason: 'no_captions', detail: 'supadata already reported no transcript for this video' }
  }
}

/**
 * The default chain with Supadata replaced by its recorded "no captions", so
 * the remaining sources still run and the diagnosis reads the same as before.
 */
export function sourcesAfterSupadataNoCaptions(
  env: Record<string, string | undefined> = process.env,
): TranscriptSource[] {
  return defaultTranscriptSources(env).map((source) =>
    source.id === 'supadata' ? new RecordedSupadataNoCaptions() : source)
}
