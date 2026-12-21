import { createHash } from 'node:crypto'

/**
 * Chunking for the knowledge index.
 *
 * Windows target ~1,000 tokens (800–1,200), estimated at 4 characters per
 * token — the same rough ratio OpenAI documents for English. Boundaries are
 * greedy from the start of the document, so appending text (a transcript that
 * is still growing, a note being extended) only changes the last chunk and
 * every earlier chunk keeps its hash — and its embedding.
 */

export const CHARS_PER_TOKEN = 4
export const CHUNK_MIN_CHARS = 800 * CHARS_PER_TOKEN
export const CHUNK_TARGET_CHARS = 1_000 * CHARS_PER_TOKEN
export const CHUNK_MAX_CHARS = 1_200 * CHARS_PER_TOKEN

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

export function hashContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Split one over-long piece at sentence boundaries, then hard-cut. */
function splitOversized(piece: string, max: number): string[] {
  if (piece.length <= max) return [piece]
  const sentences = piece.split(/(?<=[.!?])\s+/)
  const out: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (sentence.length > max) {
      if (current) {
        out.push(current)
        current = ''
      }
      for (let i = 0; i < sentence.length; i += max) out.push(sentence.slice(i, i + max))
      continue
    }
    const next = current ? `${current} ${sentence}` : sentence
    if (next.length > max) {
      out.push(current)
      current = sentence
    } else {
      current = next
    }
  }
  if (current) out.push(current)
  return out
}

/**
 * Greedy packer shared by prose and transcripts: keep adding pieces while the
 * window is under the target; past the minimum, stop before exceeding it;
 * below the minimum, keep going up to the hard maximum.
 */
function packPieces<T extends { text: string }>(
  pieces: T[],
  budget: { min: number; target: number; max: number },
  separator: string,
): T[][] {
  const windows: T[][] = []
  let current: T[] = []
  let length = 0
  for (const piece of pieces) {
    const added = (current.length ? separator.length : 0) + piece.text.length
    const fitsTarget = length + added <= budget.target
    const mayStretch = length < budget.min && length + added <= budget.max
    if (current.length && !fitsTarget && !mayStretch) {
      windows.push(current)
      current = []
      length = 0
    }
    current.push(piece)
    length += (current.length > 1 ? separator.length : 0) + piece.text.length
  }
  if (current.length) windows.push(current)
  return windows
}

function scaledBudget(header: string) {
  const overhead = header ? header.length + 2 : 0
  return {
    min: Math.max(200, CHUNK_MIN_CHARS - overhead),
    target: Math.max(400, CHUNK_TARGET_CHARS - overhead),
    max: Math.max(600, CHUNK_MAX_CHARS - overhead),
  }
}

function withHeader(header: string, body: string): string {
  return header ? `${header}\n\n${body}` : body
}

/**
 * Prose → chunks. Every chunk repeats `header` (title, date) so a chunk read
 * on its own — and its embedding — still says what it belongs to.
 */
export function chunkText(body: string, header = ''): string[] {
  const text = normalizeWhitespace(body)
  if (!text) return []
  const budget = scaledBudget(header)
  const pieces = text
    .split(/\n{2,}/)
    .flatMap((paragraph) => paragraph.length > budget.max
      ? paragraph.split('\n').flatMap((line) => splitOversized(line, budget.max))
      : [paragraph])
    .map((piece) => piece.trim())
    .filter(Boolean)
    .map((piece) => ({ text: piece }))
  return packPieces(pieces, budget, '\n\n').map((window) =>
    withHeader(header, window.map((piece) => piece.text).join('\n\n')),
  )
}

export type TranscriptSegment = {
  segment_index: number
  started_at_ms?: number | null
  ended_at_ms?: number | null
  speaker_label?: string | null
  text: string
}

export type TranscriptChunk = {
  content: string
  startMs: number | null
  endMs: number | null
  fromSegment: number
  toSegment: number
}

export function formatTimestamp(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/**
 * Consecutive transcript segments → ~1,000-token windows, each carrying the
 * time range it covers so a hit can be cited ("at 12:40").
 */
export function chunkTranscript(segments: TranscriptSegment[], header = ''): TranscriptChunk[] {
  const budget = scaledBudget(header)
  const pieces = [...segments]
    .sort((a, b) => a.segment_index - b.segment_index)
    .flatMap((segment) => {
      const words = normalizeWhitespace(segment.text ?? '')
      if (!words) return []
      const stamp = formatTimestamp(segment.started_at_ms)
      const speaker = segment.speaker_label?.trim()
      const prefix = [stamp ? `[${stamp}]` : null, speaker ? `${speaker}:` : null].filter(Boolean).join(' ')
      const line = prefix ? `${prefix} ${words}` : words
      return splitOversized(line, budget.max).map((text) => ({ text, segment }))
    })
  return packPieces(pieces, budget, '\n').map((window) => {
    const first = window[0].segment
    const last = window[window.length - 1].segment
    return {
      content: withHeader(header, window.map((piece) => piece.text).join('\n')),
      startMs: typeof first.started_at_ms === 'number' ? first.started_at_ms : null,
      endMs: typeof last.ended_at_ms === 'number'
        ? last.ended_at_ms
        : typeof last.started_at_ms === 'number' ? last.started_at_ms : null,
      fromSegment: first.segment_index,
      toSegment: last.segment_index,
    }
  })
}
