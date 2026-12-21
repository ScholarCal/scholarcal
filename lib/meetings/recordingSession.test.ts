import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CHUNK_INTERVAL_MS,
  RecordingSession,
  type AudioChunkUploader,
  type MediaCaptureFactory,
  type PendingAudioUpload,
} from './recordingSession'
import { manualClock } from './recordingTimer'

/**
 * These cover the lifecycle that used to be unreachable: it lived as closures
 * inside the meetings page, so the chunk cycle, the retry chain, and the stop
 * ordering could only be exercised by rendering a route.
 *
 * `ACC-MTG-005` is the one that matters most — a capture must outlive the view
 * that started it.
 */

type FakeRecorder = MediaRecorder & {
  emitData(bytes: number): void
  fireError(): void
}

/** A MediaRecorder that flushes on stop and restarts, like the real one. */
function fakeRecorder(): FakeRecorder {
  let state: RecordingState = 'inactive'
  const recorder = {
    mimeType: 'audio/webm',
    get state() { return state },
    ondataavailable: null as ((event: BlobEvent) => void) | null,
    onstop: null as ((event: Event) => void) | null,
    onerror: null as (() => void) | null,
    start() { state = 'recording' },
    pause() { state = 'paused' },
    resume() { state = 'recording' },
    stop() {
      state = 'inactive'
      recorder.onstop?.(new Event('stop'))
    },
    emitData(bytes: number) {
      recorder.ondataavailable?.({
        data: { size: bytes, type: 'audio/webm' } as Blob,
      } as BlobEvent)
    },
    fireError() { recorder.onerror?.() },
  }
  return recorder as unknown as FakeRecorder
}

function fakeStream(): MediaStream {
  return {
    active: true,
    getTracks: () => [{ stop: () => {} }],
    getVideoTracks: () => [],
    getAudioTracks: () => [{ stop: () => {} }],
  } as unknown as MediaStream
}

/** The level is read through a holder so a test can make the room go quiet. */
function fakeAnalyser(level: { value: number }) {
  return {
    frequencyBinCount: 4,
    fftSize: 2048,
    getByteFrequencyData: (buffer: Uint8Array) => buffer.fill(level.value),
  } as unknown as AnalyserNode
}

function harness(options: {
  level?: number
  upload?: AudioChunkUploader['upload']
} = {}) {
  const recorder = fakeRecorder()
  const uploads: PendingAudioUpload[] = []
  const clock = manualClock()
  const level = { value: options.level ?? 40 }

  const media: MediaCaptureFactory = {
    getUserMedia: async () => fakeStream(),
    getDisplayMedia: async () => fakeStream(),
    isTypeSupported: () => true,
    createRecorder: () => recorder,
    buildGraph: async () => ({
      recordingStream: fakeStream(),
      analyser: fakeAnalyser(level),
      context: { state: 'running' } as AudioContext,
      mixedSystemAudio: false,
      degradedToMicOnly: false,
      dispose: () => {},
    }),
  }

  let clockNow = 1_000_000
  const session = new RecordingSession({
    media,
    clock,
    levelClock: clock,
    now: () => clockNow,
    uploader: {
      upload: options.upload ?? (async (task) => {
        uploads.push(task)
        return { transcribed: true }
      }),
    },
  })

  // The blobs a fake recorder produces are plain objects, so Blob assembly in
  // the session has to work on them; give it a real-enough constructor.
  return {
    session,
    recorder,
    clock,
    uploads,
    level,
    advance(ms: number) {
      clockNow += ms
      clock.advance(ms)
    },
    /** Flush a chunk the way the 60s cycle does, then let its upload settle. */
    async cycle(bytes: number) {
      recorder.emitData(bytes)
      clockNow += CHUNK_INTERVAL_MS
      clock.advance(CHUNK_INTERVAL_MS)
      await session.flushUploads()
    },
  }
}

// `new Blob([...])` in a node test environment needs the pieces to be
// blob-like; the session only ever reads `.size` and `.type` off the result.
beforeEach(() => {
  vi.stubGlobal('Blob', class {
    size: number
    type: string
    constructor(parts: Array<{ size?: number }>, options?: { type?: string }) {
      this.size = parts.reduce((total, part) => total + (part?.size ?? 0), 0)
      this.type = options?.type ?? ''
    }
  })
})

describe('RecordingSession', () => {
  it('ACC-MTG-005: keeps capturing with no view attached and nothing but the clock running', async () => {
    const h = harness()
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })

    // Nothing here touches React, a route, or the DOM. This is the whole point:
    // the session's survival does not depend on anything staying mounted.
    for (let cycle = 0; cycle < 3; cycle += 1) {
      h.recorder.emitData(50_000)
      h.advance(CHUNK_INTERVAL_MS)
    }
    await h.session.flushUploads()

    expect(h.uploads).toHaveLength(3)
    expect(h.uploads.map((task) => task.segmentIndex)).toEqual([0, 1, 2])
    expect(h.session.getSnapshot().phase).toBe('recording')
    expect(h.session.activeMeetingId).toBe('m1')
  })

  it('advances the elapsed clock while recording and freezes it while paused', async () => {
    const h = harness()
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })

    h.advance(3_000)
    expect(h.session.getSnapshot().elapsedSeconds).toBe(3)

    h.session.pause()
    h.advance(5_000)
    expect(h.session.getSnapshot().elapsedSeconds).toBe(3)
    expect(h.session.getSnapshot().phase).toBe('paused')

    h.session.resume()
    h.advance(2_000)
    expect(h.session.getSnapshot().elapsedSeconds).toBe(5)
  })

  it('skips a silent chunk but still spends its segment index', async () => {
    // The index must advance even for a skipped chunk: the server keys
    // idempotency on `meeting-audio:{id}:{segmentIndex}`, so reusing one would
    // make a later real chunk collide with a segment that was never sent.
    const h = harness()
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })

    // Speech first, so the level meter is proven and its silence means something.
    await h.cycle(50_000)
    expect(h.uploads.map((task) => task.segmentIndex)).toEqual([0])

    h.level.value = 0
    await h.cycle(50_000)
    expect(h.uploads).toHaveLength(1)
    // No warning: audio has already been captured, so a quiet stretch is just a
    // quiet stretch. The "nothing is being recorded" warning is for a session
    // that has captured nothing at all.
    expect(h.session.getSnapshot().captureWarning).toBeNull()

    h.level.value = 40
    await h.cycle(50_000)
    expect(h.uploads.map((task) => task.segmentIndex)).toEqual([0, 2])
  })

  it('retains a failed chunk and drains it on retry', async () => {
    let failNext = true
    const uploaded: PendingAudioUpload[] = []
    const h = harness({
      upload: async (task) => {
        if (failNext) {
          failNext = false
          throw new Error('network down')
        }
        uploaded.push(task)
        return { transcribed: true }
      },
    })

    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })
    h.recorder.emitData(50_000)
    h.advance(CHUNK_INTERVAL_MS)
    await h.session.flushUploads()

    expect(h.session.getSnapshot().failedUploads).toBe(1)
    expect(uploaded).toHaveLength(0)

    await h.session.retryFailedUploads()
    expect(uploaded).toHaveLength(1)
    expect(h.session.getSnapshot().failedUploads).toBe(0)
  })

  it('marks the final chunk completed and reports what was captured', async () => {
    const h = harness()
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })

    h.recorder.emitData(50_000)
    h.advance(CHUNK_INTERVAL_MS)
    await h.session.flushUploads()

    h.recorder.emitData(20_000)
    const summary = await h.session.stop()

    const final = h.uploads.at(-1)
    expect(final?.completed).toBe(true)
    expect(summary.uploadedChunks).toBe(2)
    expect(summary.capturedAudioBytes).toBe(70_000)
    expect(summary.failedUploads).toBe(0)
  })

  it('holds the audio in needs_retry rather than losing it when saving fails', async () => {
    const h = harness({ upload: async () => { throw new Error('offline') } })
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })

    h.recorder.emitData(50_000)
    h.advance(CHUNK_INTERVAL_MS)
    await h.session.flushUploads()

    await expect(h.session.stop()).rejects.toThrow()
    expect(h.session.getSnapshot().phase).toBe('needs_retry')
    expect(h.session.getSnapshot().failedUploads).toBe(1)
  })

  it('stops the chunk cycle once stopped, so no further segments are produced', async () => {
    const h = harness()
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })
    h.recorder.emitData(50_000)
    await h.session.stop()

    const countAfterStop = h.uploads.length
    h.advance(CHUNK_INTERVAL_MS * 3)
    await h.session.flushUploads()

    expect(h.uploads).toHaveLength(countAfterStop)
  })

  it('refuses to start a second capture over a live one', async () => {
    const h = harness()
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })
    await expect(h.session.start({ meetingId: 'm2' })).rejects.toThrow(/already in progress/i)
  })

  it('leaves nothing running when capture cannot be opened', async () => {
    const h = harness()
    const session = new RecordingSession({
      uploader: { upload: async () => ({}) },
      clock: h.clock,
      levelClock: h.clock,
      media: {
        getUserMedia: async () => { throw new Error('NotAllowedError') },
        getDisplayMedia: async () => fakeStream(),
        isTypeSupported: () => true,
        createRecorder: () => fakeRecorder(),
        buildGraph: async () => { throw new Error('unreachable') },
      },
    })

    await expect(session.start({ meetingId: 'm1', captureSystemAudio: false })).rejects.toThrow()
    expect(session.getSnapshot().phase).toBe('idle')
    expect(session.isActive).toBe(false)
    expect(h.clock.pending).toBe(0)
  })

  it('TC-MTG-REC-21: releases the microphone when the audio graph cannot be built (MTG-021)', async () => {
    const h = harness()
    const micStop = vi.fn()
    const session = new RecordingSession({
      uploader: { upload: async () => ({}) },
      clock: h.clock,
      levelClock: h.clock,
      media: {
        getUserMedia: async () => ({ active: true, getTracks: () => [{ stop: micStop }] }) as unknown as MediaStream,
        getDisplayMedia: async () => fakeStream(),
        isTypeSupported: () => true,
        createRecorder: () => fakeRecorder(),
        buildGraph: async () => { throw new Error('AudioContext unavailable') },
      },
    })

    await expect(session.start({ meetingId: 'm1', captureSystemAudio: false })).rejects.toThrow()
    expect(micStop).toHaveBeenCalled()
  })

  it('TC-MTG-REC-22: a finalize failure after a clean upload becomes a retryable save (MTG-022)', async () => {
    const h = harness()
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })
    await h.cycle(50_000)
    h.recorder.emitData(20_000)

    const first = await h.session.stop()
    expect(first.capturedAudioBytes).toBe(70_000)
    h.session.markSaveFailed()
    expect(h.session.getSnapshot().phase).toBe('needs_retry')
    expect(h.session.isActive).toBe(true)

    // Retry save: stop() again re-drains (nothing left) and reports the same capture.
    const retried = await h.session.stop()
    expect(retried).toEqual(first)
    expect(h.uploads).toHaveLength(2)
  })

  it('TC-MTG-REC-23: markSaveFailed never resurrects an idle or recording session', async () => {
    const h = harness()
    h.session.markSaveFailed()
    expect(h.session.getSnapshot().phase).toBe('idle')
    await h.session.start({ meetingId: 'm1', captureSystemAudio: false })
    h.session.markSaveFailed()
    expect(h.session.getSnapshot().phase).toBe('recording')
  })
})
