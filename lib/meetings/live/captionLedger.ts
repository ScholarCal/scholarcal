/**
 * Client-side record of committed live-caption phrases, so each uploaded audio
 * chunk can carry the captions that cover it (PERF-014).
 *
 * Times are wall-clock ms (the same clock `RecordingSession` stamps chunks
 * with) and are converted to recording-relative offsets per chunk. A phrase
 * belongs to the chunk in which it was committed (its end), so every phrase is
 * sent exactly once and is always complete by the time its chunk uploads —
 * the chunk is cut after the commit arrived. A phrase still open at the cut
 * only marks coverage; its text goes with the next chunk, or (marked
 * provisional) with the final chunk when there is no next one.
 */

import type { ChunkCaptions } from './captionCoverage'
import type { LiveTranscriptState } from './liveTranscript'

type LedgerPhrase = { text: string; startedAt: number; endedAt: number; provisional: boolean }

export type CaptionChunkRequest = {
  startedAtMs: number
  endedAtMs: number
  completed: boolean
}

/** Phrases older than this are no longer needed by any chunk and are dropped. */
const RETAIN_MS = 30 * 60 * 1000

export class CaptionLedger {
  private phrases: LedgerPhrase[] = []
  private openStartedAt: number | null = null
  private openText = ''
  private seenCommitted = 0
  private readonly now: () => number

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? Date.now
  }

  reset(): void {
    this.phrases = []
    this.openStartedAt = null
    this.openText = ''
    this.seenCommitted = 0
  }

  /**
   * Feed one socket state. `state.committed` is cumulative for one socket, so
   * only phrases beyond what this socket already reported are new.
   */
  observe(state: LiveTranscriptState): void {
    const at = this.now()
    const fresh = state.committed.slice(this.seenCommitted)
    this.seenCommitted = state.committed.length
    for (const text of fresh) this.commit(text, at)
    if (state.partial.trim()) {
      if (this.openStartedAt === null) this.openStartedAt = at
      this.openText = state.partial.trim()
    }
  }

  /**
   * The socket closed or was replaced. The partial text is kept, marked
   * provisional: it may lag behind the audio, so the server batch-transcribes
   * the chunk that holds it instead of trusting it.
   */
  socketClosed(): void {
    if (this.openText) this.commit(this.openText, this.now(), true)
    this.openStartedAt = null
    this.openText = ''
    this.seenCommitted = 0
  }

  /** Captions for one chunk, relative to `originMs`; null when there is nothing to send. */
  forChunk(chunk: CaptionChunkRequest, originMs: number): ChunkCaptions | null {
    if (!originMs) return null
    const chunkStart = originMs + chunk.startedAtMs
    const chunkEnd = originMs + chunk.endedAtMs
    this.prune(chunkStart)
    const picked = this.phrases.filter((phrase) =>
      phrase.endedAt > chunkStart && (chunk.completed || phrase.endedAt <= chunkEnd))
    const segments: ChunkCaptions['segments'] = picked.map((phrase) => ({
      text: phrase.text,
      startedAtMs: Math.max(0, phrase.startedAt - originMs),
      endedAtMs: Math.max(0, phrase.endedAt - originMs),
      ...(phrase.provisional ? { provisional: true } : {}),
    }))
    let openPhraseStartedAtMs: number | null = null
    if (this.openStartedAt !== null && this.openStartedAt < chunkEnd) {
      if (chunk.completed && this.openText) {
        // Nothing follows the final chunk, so the open phrase's text rides here.
        segments.push({
          text: this.openText,
          startedAtMs: Math.max(0, this.openStartedAt - originMs),
          endedAtMs: Math.max(0, chunk.endedAtMs),
          provisional: true,
        })
      } else {
        openPhraseStartedAtMs = Math.max(0, this.openStartedAt - originMs)
      }
    }
    if (segments.length === 0 && openPhraseStartedAtMs === null) return null
    return { segments, openPhraseStartedAtMs }
  }

  private commit(text: string, at: number, provisional = false): void {
    const trimmed = text.trim()
    const startedAt = this.openStartedAt ?? at
    this.openStartedAt = null
    this.openText = ''
    if (!trimmed) return
    this.phrases.push({ text: trimmed, startedAt, endedAt: at, provisional })
  }

  private prune(before: number): void {
    const cutoff = before - RETAIN_MS
    if (this.phrases.length && this.phrases[0].endedAt < cutoff) {
      this.phrases = this.phrases.filter((phrase) => phrase.endedAt >= cutoff)
    }
  }
}
