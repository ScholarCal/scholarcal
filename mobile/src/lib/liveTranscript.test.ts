import { describe, expect, it } from 'vitest'
import { readMessage } from './liveTranscript'

describe('readMessage', () => {
  it('TC-LIVE-1: reads a partial and a committed transcript', () => {
    expect(readMessage('{"type":"PARTIAL_TRANSCRIPT","text":"hello wor"}'))
      .toEqual({ kind: 'partial', text: 'hello wor' })
    expect(readMessage('{"type":"COMMITTED_TRANSCRIPT","text":"hello world"}'))
      .toEqual({ kind: 'committed', text: 'hello world' })
  })

  it('TC-LIVE-2: accepts the timestamped committed variant', () => {
    // Scribe emits COMMITTED_TRANSCRIPT_WITH_TIMESTAMPS when timestamps are on;
    // matching the exact string would silently show nothing.
    expect(readMessage('{"type":"COMMITTED_TRANSCRIPT_WITH_TIMESTAMPS","text":"done"}'))
      .toEqual({ kind: 'committed', text: 'done' })
  })

  it('TC-LIVE-3: tolerates transcript as well as text', () => {
    expect(readMessage('{"type":"PARTIAL_TRANSCRIPT","transcript":"maybe"}'))
      .toEqual({ kind: 'partial', text: 'maybe' })
  })

  it('TC-LIVE-4: ignores anything without usable text', () => {
    expect(readMessage('{"type":"PARTIAL_TRANSCRIPT","text":"   "}')).toBeNull()
    expect(readMessage('{"type":"PARTIAL_TRANSCRIPT"}')).toBeNull()
  })

  it('TC-LIVE-5: an unknown event type is skipped, not guessed at', () => {
    expect(readMessage('{"type":"AUDIO_ACK","text":"ignore me"}')).toBeNull()
    expect(readMessage('{"text":"no type at all"}')).toBeNull()
  })

  it('TC-LIVE-6: malformed JSON never throws into the socket handler', () => {
    expect(readMessage('not json')).toBeNull()
    expect(readMessage('')).toBeNull()
  })
})
