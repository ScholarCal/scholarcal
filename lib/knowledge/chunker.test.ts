import { describe, expect, it } from 'vitest'
import {
  CHUNK_MAX_CHARS,
  CHUNK_MIN_CHARS,
  chunkText,
  chunkTranscript,
  estimateTokens,
  formatTimestamp,
  hashContent,
} from './chunker'

const paragraph = (i: number, length = 600) => `Paragraph ${i}. ` + 'lorem ipsum dolor sit amet '.repeat(Math.ceil(length / 27)).slice(0, length).trim()

describe('knowledge chunker (KNW-002)', () => {
  it('TC-KNW-CHUNK-01: keeps short prose as one chunk with the header repeated', () => {
    const chunks = chunkText('Golden asked about the grant.\n\nWe agreed to follow up.', 'Note: Grant (2026-11-01)')
    expect(chunks).toEqual(['Note: Grant (2026-11-01)\n\nGolden asked about the grant.\n\nWe agreed to follow up.'])
    expect(chunkText('   \n\n  ', 'header')).toEqual([])
  })

  it('TC-KNW-CHUNK-02: packs long prose into 800-1,200-token windows, each prefixed by the header', () => {
    const body = Array.from({ length: 40 }, (_, i) => paragraph(i)).join('\n\n')
    const header = 'Meeting summary: Planning (2026-11-01)'
    const chunks = chunkText(body, header)
    expect(chunks.length).toBeGreaterThan(4)
    for (const chunk of chunks) {
      expect(chunk.startsWith(`${header}\n\n`)).toBe(true)
      expect(chunk.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS)
    }
    for (const chunk of chunks.slice(0, -1)) expect(chunk.length).toBeGreaterThanOrEqual(CHUNK_MIN_CHARS)
    // Nothing lost.
    const rebuilt = chunks.map((chunk) => chunk.slice(header.length + 2)).join('\n\n')
    expect(rebuilt).toBe(body)
  })

  it('TC-KNW-CHUNK-03: hard-splits a single paragraph longer than the maximum', () => {
    const giant = 'x'.repeat(CHUNK_MAX_CHARS * 2 + 10)
    const chunks = chunkText(giant)
    expect(chunks.length).toBe(3)
    expect(chunks.every((chunk) => chunk.length <= CHUNK_MAX_CHARS)).toBe(true)
    expect(chunks.join('')).toBe(giant)
  })

  it('TC-KNW-CHUNK-04: appending text keeps every earlier chunk (and its hash) unchanged', () => {
    const base = Array.from({ length: 30 }, (_, i) => paragraph(i)).join('\n\n')
    const before = chunkText(base, 'h')
    const after = chunkText(`${base}\n\n${paragraph(99)}\n\n${paragraph(100)}`, 'h')
    expect(after.slice(0, before.length - 1).map(hashContent)).toEqual(before.slice(0, -1).map(hashContent))
  })

  it('TC-KNW-CHUNK-05: groups consecutive transcript segments into timed windows', () => {
    const segments = Array.from({ length: 120 }, (_, i) => ({
      segment_index: i,
      started_at_ms: i * 10_000,
      ended_at_ms: i * 10_000 + 9_000,
      speaker_label: i % 2 ? 'Golden' : 'Ethan',
      text: `Segment ${i} ` + 'we talked about the budget and timeline '.repeat(4),
    }))
    // Out of order input is sorted by segment_index.
    const chunks = chunkTranscript([...segments].reverse(), 'Meeting transcript: Sync (2026-11-01)')
    expect(chunks.length).toBeGreaterThan(2)
    expect(chunks[0].fromSegment).toBe(0)
    expect(chunks[0].startMs).toBe(0)
    expect(chunks[0].content).toContain('[00:00] Ethan: Segment 0')
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i].fromSegment).toBe(chunks[i - 1].toSegment + 1)
      expect(chunks[i].startMs).toBe(chunks[i].fromSegment * 10_000)
    }
    const last = chunks[chunks.length - 1]
    expect(last.toSegment).toBe(119)
    expect(last.endMs).toBe(119 * 10_000 + 9_000)
    for (const chunk of chunks) expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS)
    for (const chunk of chunks.slice(0, -1)) expect(chunk.content.length).toBeGreaterThanOrEqual(CHUNK_MIN_CHARS)
  })

  it('TC-KNW-CHUNK-06: skips empty segments and tolerates missing timestamps', () => {
    const chunks = chunkTranscript([
      { segment_index: 0, text: '  ' },
      { segment_index: 1, text: 'hello there', speaker_label: null, started_at_ms: null },
    ])
    expect(chunks).toEqual([{ content: 'hello there', startMs: null, endMs: null, fromSegment: 1, toSegment: 1 }])
    expect(chunkTranscript([])).toEqual([])
  })

  it('TC-KNW-CHUNK-07: hashes content deterministically and estimates ~4 chars/token', () => {
    expect(hashContent('abc')).toBe(hashContent('abc'))
    expect(hashContent('abc')).not.toBe(hashContent('abd'))
    expect(hashContent('abc')).toMatch(/^[0-9a-f]{64}$/)
    expect(estimateTokens('x'.repeat(4000))).toBe(1000)
    expect(formatTimestamp(3_725_000)).toBe('1:02:05')
    expect(formatTimestamp(65_000)).toBe('01:05')
    expect(formatTimestamp(null)).toBeNull()
  })
})
