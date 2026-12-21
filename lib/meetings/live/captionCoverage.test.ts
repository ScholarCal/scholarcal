import { describe, expect, it } from 'vitest'
import {
  CAPTION_GAP_THRESHOLD_MS,
  captionTranscriptText,
  decideChunkTranscriptSource,
  findCaptionGaps,
  longestGapMs,
  parseChunkCaptions,
  reuseLiveCaptionsEnabled,
  type ChunkCaptions,
} from './captionCoverage'

const chunk = { startedAtMs: 0, endedAtMs: 60_000 }
const seg = (startedAtMs: number, endedAtMs: number, text = `t${startedAtMs}`) => ({ text, startedAtMs, endedAtMs })
const captions = (segments: ReturnType<typeof seg>[], openPhraseStartedAtMs: number | null = null): ChunkCaptions => ({ segments, openPhraseStartedAtMs })

describe('caption coverage (PERF-014)', () => {
  it('TC-PERF-014-01: finds leading, inner and trailing gaps, clipped to the chunk', () => {
    const gaps = findCaptionGaps(chunk, captions([seg(-5_000, 10_000), seg(12_000, 20_000), seg(50_000, 55_000)]))
    expect(gaps).toEqual([
      { startMs: 10_000, endMs: 12_000 },
      { startMs: 20_000, endMs: 50_000 },
      { startMs: 55_000, endMs: 60_000 },
    ])
    expect(longestGapMs(gaps)).toBe(30_000)
  })

  it('TC-PERF-014-02: an open phrase covers the chunk up to the cut', () => {
    expect(findCaptionGaps(chunk, captions([seg(0, 25_000)], 26_000))).toEqual([{ startMs: 25_000, endMs: 26_000 }])
    expect(findCaptionGaps(chunk, captions([], 0))).toEqual([])
  })

  it('TC-PERF-014-03: merges overlapping phrases', () => {
    expect(findCaptionGaps(chunk, captions([seg(0, 40_000), seg(30_000, 60_000)]))).toEqual([])
  })

  it('TC-PERF-014-04: uses captions when every gap is under the threshold', () => {
    const decision = decideChunkTranscriptSource({
      chunk,
      captions: captions([seg(1_000, 29_000, 'first part.'), seg(30_000, 59_000, 'second part.')]),
      enabled: true,
    })
    expect(decision).toEqual({ source: 'live_captions', text: 'first part. second part.', longestGapMs: 1_000, segmentCount: 2 })
  })

  it('TC-PERF-014-05: a gap of exactly the threshold sends the chunk to batch', () => {
    const decision = decideChunkTranscriptSource({
      chunk,
      captions: captions([seg(0, 30_000)]),
      enabled: true,
    })
    expect(decision).toEqual({ source: 'batch', reason: 'gap', longestGapMs: CAPTION_GAP_THRESHOLD_MS })
    const under = decideChunkTranscriptSource({ chunk, captions: captions([seg(0, 30_001)]), enabled: true })
    expect(under.source).toBe('live_captions')
  })

  it('TC-PERF-014-06: no captions, empty text, missing timestamps or the kill switch mean batch', () => {
    expect(decideChunkTranscriptSource({ chunk, captions: null, enabled: true })).toMatchObject({ source: 'batch', reason: 'no_captions' })
    expect(decideChunkTranscriptSource({ chunk, captions: captions([], 0), enabled: true })).toMatchObject({ source: 'batch', reason: 'no_captions' })
    expect(decideChunkTranscriptSource({ chunk: {}, captions: captions([seg(0, 60_000)]), enabled: true })).toMatchObject({ source: 'batch', reason: 'no_timestamps' })
    expect(decideChunkTranscriptSource({ chunk, captions: captions([seg(0, 60_000)]), enabled: false })).toMatchObject({ source: 'batch', reason: 'disabled' })
  })

  it('TC-PERF-014-07: a short final chunk with no captions still gets batch transcription', () => {
    expect(decideChunkTranscriptSource({ chunk: { startedAtMs: 0, endedAtMs: 8_000 }, captions: null, enabled: true }).source).toBe('batch')
  })

  it('TC-PERF-014-16: the final chunk and unfinalized partial text always go to batch', () => {
    const covering = captions([seg(0, 30_000, 'The deadline is'), seg(30_000, 60_000, 'December')])
    expect(decideChunkTranscriptSource({ chunk, captions: covering, enabled: true }).source).toBe('live_captions')
    // Stopping closes the socket before the last words are finalized.
    expect(decideChunkTranscriptSource({ chunk, captions: covering, enabled: true, final: true }))
      .toEqual({ source: 'batch', reason: 'final_chunk', longestGapMs: null })
    const cutOff = captions([seg(0, 30_000, 'The deadline is'), { ...seg(30_000, 59_000, 'December'), provisional: true }])
    expect(decideChunkTranscriptSource({ chunk, captions: cutOff, enabled: true }))
      .toEqual({ source: 'batch', reason: 'unfinalized', longestGapMs: null })
    expect(parseChunkCaptions(JSON.stringify(cutOff))?.segments[1].provisional).toBe(true)
    expect(parseChunkCaptions(JSON.stringify({ segments: [{ ...seg(0, 1, 'x'), provisional: 'yes' }] }))).toBeNull()
  })

  it('TC-PERF-014-08: parses only well-formed, bounded caption payloads', () => {
    expect(parseChunkCaptions(JSON.stringify(captions([seg(0, 10, ' hi ')])))).toEqual(captions([seg(0, 10, 'hi')]))
    expect(parseChunkCaptions('not json')).toBeNull()
    expect(parseChunkCaptions(null)).toBeNull()
    expect(parseChunkCaptions(JSON.stringify({ segments: [seg(10, 5)] }))).toBeNull()
    expect(parseChunkCaptions(JSON.stringify({ segments: [{ text: 'x', startedAtMs: -1, endedAtMs: 4 }] }))).toBeNull()
    expect(parseChunkCaptions(JSON.stringify({ segments: [seg(0, 1, 'x'.repeat(5_001))] }))).toBeNull()
    expect(parseChunkCaptions(JSON.stringify({ segments: [], openPhraseStartedAtMs: 'soon' }))).toBeNull()
    expect(parseChunkCaptions(JSON.stringify({ segments: [seg(0, 1, '   ')] }))).toEqual(captions([]))
  })

  it('TC-PERF-014-09: joins phrases in spoken order', () => {
    expect(captionTranscriptText(captions([seg(20, 30, 'second'), seg(0, 10, 'first')]))).toBe('first second')
  })

  it('TC-PERF-014-10: the kill switch only turns off on an explicit false', () => {
    expect(reuseLiveCaptionsEnabled({})).toBe(true)
    expect(reuseLiveCaptionsEnabled({ MEETINGS_REUSE_LIVE_CAPTIONS: 'False' })).toBe(false)
  })
})
