/**
 * Reusing realtime captions as the meeting transcript (PERF-014).
 *
 * Paid plans stream the meeting to ElevenLabs Scribe for live captions while
 * the same audio is uploaded in ~60 s chunks and batch-transcribed. Paying for
 * both is paying twice for one transcript. When the captions demonstrably
 * covered a chunk, the committed caption text becomes that chunk's transcript
 * and the batch pass is skipped. Every chunk the captions did not cover — the
 * socket dropped, the plan has no captions, the client sent nothing, a long
 * stretch without a committed phrase — still goes through batch transcription,
 * so the batch path remains the safety net and nothing is lost.
 *
 * Pure functions only: the route decides with these and the tests pin them.
 *
 * Rollback: MEETINGS_REUSE_LIVE_CAPTIONS=false sends every chunk to batch
 * transcription again (the previous behaviour).
 */

/** One committed caption phrase, in ms from the recording start. */
export type CaptionSegment = {
  text: string
  startedAtMs: number
  endedAtMs: number
  /**
   * Partial (not finalized) recognition, kept because the socket closed before
   * the phrase was committed. It may lag behind the audio, so a chunk holding
   * one is batch-transcribed.
   */
  provisional?: boolean
}

/** What the client attaches to one audio chunk upload. */
export type ChunkCaptions = {
  segments: CaptionSegment[]
  /**
   * A phrase still being spoken when the chunk was cut. Its text arrives with
   * the next chunk, but it proves the captions were live up to the cut, so it
   * counts toward this chunk's coverage.
   */
  openPhraseStartedAtMs: number | null
}

export type ChunkWindow = { startedAtMs: number; endedAtMs: number }

export type TimeSpan = { startMs: number; endMs: number }

export type ChunkTranscriptDecision =
  | { source: 'live_captions'; text: string; longestGapMs: number; segmentCount: number }
  | {
    source: 'batch'
    reason: 'disabled' | 'no_captions' | 'no_timestamps' | 'gap' | 'final_chunk' | 'unfinalized'
    longestGapMs: number | null
  }

/** A stretch this long without caption coverage sends the whole chunk to batch. */
export const CAPTION_GAP_THRESHOLD_MS = 30_000

const MAX_OFFSET_MS = 12 * 60 * 60 * 1000
const MAX_SEGMENTS = 400
const MAX_SEGMENT_CHARS = 5_000
const MAX_TOTAL_CHARS = 20_000

export function reuseLiveCaptionsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.MEETINGS_REUSE_LIVE_CAPTIONS?.trim().toLowerCase() !== 'false'
}

function isOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_OFFSET_MS
}

/**
 * Validates the client's `live_captions` form field. Anything malformed or
 * oversized returns null, which means "no usable captions" and therefore a
 * batch pass — never an error for the upload.
 */
export function parseChunkCaptions(raw: unknown): ChunkCaptions | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_TOTAL_CHARS * 2) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const { segments, openPhraseStartedAtMs } = parsed as { segments?: unknown; openPhraseStartedAtMs?: unknown }
  if (!Array.isArray(segments) || segments.length > MAX_SEGMENTS) return null
  const clean: CaptionSegment[] = []
  let totalChars = 0
  for (const segment of segments) {
    if (!segment || typeof segment !== 'object') return null
    const { text, startedAtMs, endedAtMs, provisional } = segment as Record<string, unknown>
    if (typeof text !== 'string' || text.length > MAX_SEGMENT_CHARS) return null
    if (provisional !== undefined && typeof provisional !== 'boolean') return null
    if (!isOffset(startedAtMs) || !isOffset(endedAtMs) || endedAtMs < startedAtMs) return null
    const trimmed = text.trim()
    if (!trimmed) continue
    totalChars += trimmed.length
    if (totalChars > MAX_TOTAL_CHARS) return null
    clean.push({ text: trimmed, startedAtMs, endedAtMs, ...(provisional ? { provisional: true } : {}) })
  }
  const open = openPhraseStartedAtMs ?? null
  if (open !== null && !isOffset(open)) return null
  return { segments: clean, openPhraseStartedAtMs: open }
}

/** Intervals inside the chunk that no caption phrase covered, in order. */
export function findCaptionGaps(chunk: ChunkWindow, captions: ChunkCaptions): TimeSpan[] {
  const start = chunk.startedAtMs
  const end = chunk.endedAtMs
  if (end <= start) return []
  const covered: TimeSpan[] = captions.segments.map((segment) => ({
    startMs: segment.startedAtMs,
    endMs: segment.endedAtMs,
  }))
  if (captions.openPhraseStartedAtMs !== null) {
    covered.push({ startMs: captions.openPhraseStartedAtMs, endMs: end })
  }
  const clipped = covered
    .map((span) => ({ startMs: Math.max(start, span.startMs), endMs: Math.min(end, span.endMs) }))
    .filter((span) => span.endMs > span.startMs)
    .sort((a, b) => a.startMs - b.startMs)

  const gaps: TimeSpan[] = []
  let cursor = start
  for (const span of clipped) {
    if (span.startMs > cursor) gaps.push({ startMs: cursor, endMs: span.startMs })
    cursor = Math.max(cursor, span.endMs)
  }
  if (cursor < end) gaps.push({ startMs: cursor, endMs: end })
  return gaps
}

export function longestGapMs(gaps: TimeSpan[]): number {
  return gaps.reduce((longest, gap) => Math.max(longest, gap.endMs - gap.startMs), 0)
}

/** Caption phrases joined in spoken order, as the chunk's transcript text. */
export function captionTranscriptText(captions: ChunkCaptions): string {
  return [...captions.segments]
    .sort((a, b) => a.endedAtMs - b.endedAtMs)
    .map((segment) => segment.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Captions or batch for one uploaded chunk.
 *
 * Captions win only when there is caption text for the chunk, the chunk has
 * timestamps to measure coverage against, every phrase in it was finalized by
 * the recognizer, and no uncovered stretch inside it reaches the gap
 * threshold. A long silence therefore costs one cheap batch pass rather than
 * risking a hole in the transcript.
 *
 * The final chunk of a recording is always batch-transcribed: stopping closes
 * the caption socket before the recognizer has finalized the last words, so
 * captions cannot vouch for the recording's tail. It is at most one chunk.
 */
export function decideChunkTranscriptSource(input: {
  chunk: Partial<ChunkWindow>
  captions: ChunkCaptions | null
  enabled: boolean
  /** True for the recording's last chunk. */
  final?: boolean
  gapThresholdMs?: number
}): ChunkTranscriptDecision {
  if (!input.enabled) return { source: 'batch', reason: 'disabled', longestGapMs: null }
  if (input.final) return { source: 'batch', reason: 'final_chunk', longestGapMs: null }
  const captions = input.captions
  if (!captions || captions.segments.length === 0) {
    return { source: 'batch', reason: 'no_captions', longestGapMs: null }
  }
  const { startedAtMs, endedAtMs } = input.chunk
  if (!isOffset(startedAtMs) || !isOffset(endedAtMs) || endedAtMs <= startedAtMs) {
    return { source: 'batch', reason: 'no_timestamps', longestGapMs: null }
  }
  if (captions.segments.some((segment) => segment.provisional)) {
    return { source: 'batch', reason: 'unfinalized', longestGapMs: null }
  }
  const text = captionTranscriptText(captions)
  if (!text) return { source: 'batch', reason: 'no_captions', longestGapMs: null }
  const gap = longestGapMs(findCaptionGaps({ startedAtMs, endedAtMs }, captions))
  if (gap >= (input.gapThresholdMs ?? CAPTION_GAP_THRESHOLD_MS)) {
    return { source: 'batch', reason: 'gap', longestGapMs: gap }
  }
  return { source: 'live_captions', text, longestGapMs: gap, segmentCount: captions.segments.length }
}
