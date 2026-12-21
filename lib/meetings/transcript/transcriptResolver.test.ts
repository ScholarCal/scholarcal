import { describe, expect, it } from 'vitest'
import { MeetingError } from '../errors'
import { TranscriptResolver } from './TranscriptResolver'
import { diagnoseTranscriptFailure, isWorkerRetryable } from './diagnosis'
import type { DeclineReason, SourceOutcome, TranscriptSource } from './types'

const VIDEO = { videoId: 'pEMQeRQ51Rw', url: 'https://www.youtube.com/watch?v=pEMQeRQ51Rw' }

function source(id: string, outcome: SourceOutcome | (() => Promise<never>)): TranscriptSource & { calls: number } {
  const stub = {
    id,
    calls: 0,
    async fetch(): Promise<SourceOutcome> {
      stub.calls += 1
      if (typeof outcome === 'function') return outcome()
      return outcome
    },
  }
  return stub
}

const declines = (reason: DeclineReason): SourceOutcome => ({ ok: false, reason })

describe('TranscriptResolver', () => {
  it('TC-YT-R1: returns the first source that produces a transcript', async () => {
    const first = source('a', declines('no_captions'))
    const second = source('b', { ok: true, transcript: 'hello world', language: 'en' })
    const third = source('c', { ok: true, transcript: 'never reached', language: 'en' })

    const resolved = await new TranscriptResolver([first, second, third]).resolve(VIDEO)
    expect(resolved).toEqual({ transcript: 'hello world', language: 'en', sourceId: 'b' })
    expect(third.calls).toBe(0)
  })

  it('TC-YT-R2: a source that throws does not take the chain down', async () => {
    const broken = source('broken', async () => { throw new Error('socket hang up') })
    const working = source('working', { ok: true, transcript: 'recovered', language: 'en' })

    const resolved = await new TranscriptResolver([broken, working]).resolve(VIDEO)
    expect(resolved.sourceId).toBe('working')
  })

  it('TC-YT-R3: a blocked chain reports the block, not "no captions"', async () => {
    // The live failure: timedtext answers 200 with an empty body and the player
    // reports UNPLAYABLE, for every video, from any unauthenticated server.
    const error = await new TranscriptResolver([
      source('timedtext', { ok: false, reason: 'blocked', detail: 'empty body' }),
      source('innertube', { ok: false, reason: 'blocked', detail: 'player UNPLAYABLE' }),
    ]).resolve(VIDEO).catch((caught: unknown) => caught as MeetingError)

    expect(error).toBeInstanceOf(MeetingError)
    expect((error as MeetingError).code).toBe('YOUTUBE_TRANSCRIPT_BLOCKED')
    expect((error as MeetingError).message).toMatch(/blocking automated transcript access/i)
    expect((error as MeetingError).details?.attempts).toHaveLength(2)
  })

  it('TC-YT-R4: a removed video stops the chain immediately', async () => {
    const later = source('later', { ok: true, transcript: 'unreachable', language: 'en' })
    const error = await new TranscriptResolver([source('player', declines('unavailable')), later])
      .resolve(VIDEO).catch((caught: unknown) => caught as MeetingError)

    expect((error as MeetingError).code).toBe('YOUTUBE_VIDEO_UNAVAILABLE')
    expect(later.calls).toBe(0)
  })

  it('TC-YT-R5: a genuinely caption-less video keeps the old code, so it still queues', async () => {
    const error = await new TranscriptResolver([source('timedtext', declines('no_captions'))])
      .resolve(VIDEO).catch((caught: unknown) => caught as MeetingError)

    expect((error as MeetingError).code).toBe('YOUTUBE_TRANSCRIPT_UNAVAILABLE')
    expect(isWorkerRetryable(error as MeetingError)).toBe(true)
  })
})

describe('diagnoseTranscriptFailure', () => {
  it('TC-YT-D1: reports the most severe reason any source gave', () => {
    expect(diagnoseTranscriptFailure([
      { id: 'a', reason: 'no_captions' },
      { id: 'b', reason: 'blocked' },
    ]).code).toBe('YOUTUBE_TRANSCRIPT_BLOCKED')

    expect(diagnoseTranscriptFailure([
      { id: 'a', reason: 'blocked' },
      { id: 'b', reason: 'unavailable' },
    ]).code).toBe('YOUTUBE_VIDEO_UNAVAILABLE')
  })

  it('TC-YT-D2: only a removed video refuses the worker', () => {
    expect(diagnoseTranscriptFailure([{ id: 'a', reason: 'unavailable' }]).retryableByWorker).toBe(false)
    for (const reason of ['blocked', 'network', 'no_captions', 'not_configured'] as DeclineReason[]) {
      expect(diagnoseTranscriptFailure([{ id: 'a', reason }]).retryableByWorker).toBe(true)
    }
  })

  it('TC-YT-D3: an empty chain is a configuration problem, not a video problem', () => {
    expect(diagnoseTranscriptFailure([]).code).toBe('YOUTUBE_TRANSCRIPT_UNAVAILABLE')
  })
})

describe('isWorkerRetryable', () => {
  it('TC-YT-D4: an error raised before the resolver existed still routes by its code', () => {
    expect(isWorkerRetryable({ code: 'YOUTUBE_TRANSCRIPT_UNAVAILABLE' })).toBe(true)
    expect(isWorkerRetryable({ code: 'YOUTUBE_INVALID_URL' })).toBe(false)
  })

  it('TC-YT-D5: the resolver’s own verdict wins over the code', () => {
    expect(isWorkerRetryable({
      code: 'YOUTUBE_VIDEO_UNAVAILABLE',
      details: { retryableByWorker: false },
    })).toBe(false)
    expect(isWorkerRetryable({
      code: 'YOUTUBE_TRANSCRIPT_BLOCKED',
      details: { retryableByWorker: true },
    })).toBe(true)
  })
})
