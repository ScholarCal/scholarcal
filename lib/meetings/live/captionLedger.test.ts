import { describe, expect, it } from 'vitest'
import { CaptionLedger } from './captionLedger'
import { httpAudioChunkUploader } from '../audioChunkUploader'

const ORIGIN = 1_000_000

function clock(start = ORIGIN) {
  let now = start
  return { now: () => now, set: (ms: number) => { now = ORIGIN + ms } }
}

describe('CaptionLedger (PERF-014)', () => {
  it('TC-PERF-014-11: assigns each committed phrase to the chunk it was committed in, once', () => {
    const c = clock()
    const ledger = new CaptionLedger({ now: c.now })
    c.set(2_000); ledger.observe({ committed: [], partial: 'hello' })
    c.set(9_000); ledger.observe({ committed: ['hello there.'], partial: '' })
    c.set(58_000); ledger.observe({ committed: ['hello there.'], partial: 'crossing the' })
    c.set(63_000); ledger.observe({ committed: ['hello there.', 'crossing the boundary.'], partial: '' })

    const first = ledger.forChunk({ startedAtMs: 0, endedAtMs: 60_000, completed: false }, ORIGIN)
    expect(first).toEqual({
      segments: [{ text: 'hello there.', startedAtMs: 2_000, endedAtMs: 9_000 }],
      openPhraseStartedAtMs: null,
    })
    const second = ledger.forChunk({ startedAtMs: 60_000, endedAtMs: 120_000, completed: false }, ORIGIN)
    expect(second?.segments).toEqual([{ text: 'crossing the boundary.', startedAtMs: 58_000, endedAtMs: 63_000 }])
  })

  it('TC-PERF-014-12: reports an open phrase as coverage, and sends its text with the final chunk', () => {
    const c = clock()
    const ledger = new CaptionLedger({ now: c.now })
    c.set(40_000); ledger.observe({ committed: [], partial: 'still talking' })
    expect(ledger.forChunk({ startedAtMs: 0, endedAtMs: 60_000, completed: false }, ORIGIN))
      .toEqual({ segments: [], openPhraseStartedAtMs: 40_000 })
    expect(ledger.forChunk({ startedAtMs: 0, endedAtMs: 61_000, completed: true }, ORIGIN))
      .toEqual({ segments: [{ text: 'still talking', startedAtMs: 40_000, endedAtMs: 61_000, provisional: true }], openPhraseStartedAtMs: null })
  })

  it('TC-PERF-014-13: keeps the partial when the socket drops and restarts counting for the next socket', () => {
    const c = clock()
    const ledger = new CaptionLedger({ now: c.now })
    c.set(5_000); ledger.observe({ committed: ['one.'], partial: 'two' })
    c.set(7_000); ledger.socketClosed()
    c.set(40_000); ledger.observe({ committed: ['three.'], partial: '' })
    const chunk = ledger.forChunk({ startedAtMs: 0, endedAtMs: 60_000, completed: false }, ORIGIN)
    expect(chunk?.segments.map((segment) => segment.text)).toEqual(['one.', 'two', 'three.'])
    // The cut-off partial is marked provisional, so the server will not trust it.
    expect(chunk?.segments.map((segment) => segment.provisional ?? false)).toEqual([false, true, false])
  })

  it('TC-PERF-014-14: sends nothing without an origin or captions, and forgets on reset', () => {
    const c = clock()
    const ledger = new CaptionLedger({ now: c.now })
    expect(ledger.forChunk({ startedAtMs: 0, endedAtMs: 60_000, completed: false }, ORIGIN)).toBeNull()
    c.set(1_000); ledger.observe({ committed: ['x.'], partial: '' })
    expect(ledger.forChunk({ startedAtMs: 0, endedAtMs: 60_000, completed: false }, 0)).toBeNull()
    ledger.reset()
    expect(ledger.forChunk({ startedAtMs: 0, endedAtMs: 60_000, completed: false }, ORIGIN)).toBeNull()
  })

  it('TC-PERF-014-15: the uploader attaches live_captions and never fails because of them', async () => {
    const bodies: FormData[] = []
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      bodies.push(init.body as FormData)
      return new Response(JSON.stringify({ transcribed: true }), { status: 200 })
    }) as unknown as typeof fetch
    const task = { meetingId: 'm1', blob: new Blob(['a']), mimeType: 'audio/webm', segmentIndex: 0, completed: false, startedAtMs: 0, endedAtMs: 60_000 }
    await httpAudioChunkUploader(fetchImpl, { captionsFor: () => ({ segments: [{ text: 'hi', startedAtMs: 0, endedAtMs: 10 }], openPhraseStartedAtMs: null }) }).upload(task)
    await httpAudioChunkUploader(fetchImpl, { captionsFor: () => { throw new Error('boom') } }).upload(task)
    await httpAudioChunkUploader(fetchImpl).upload(task)
    expect(JSON.parse(String(bodies[0].get('live_captions')))).toEqual({ segments: [{ text: 'hi', startedAtMs: 0, endedAtMs: 10 }], openPhraseStartedAtMs: null })
    expect(bodies[1].get('live_captions')).toBeNull()
    expect(bodies[2].get('live_captions')).toBeNull()
  })
})
