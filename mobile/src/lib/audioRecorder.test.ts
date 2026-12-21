import { describe, expect, it, vi } from 'vitest'

import { createChunkedRecorder, type ChunkedRecorderDeps } from './audioRecorder'

/**
 * MTG-024: the iPhone recorder must survive WKWebView taking the microphone
 * (backgrounding, lock, a call) and must not drop the tail when Stop lands
 * during a minute rotation.
 */

type Listener = () => void

function fakeTrack() {
  const listeners = new Map<string, Listener[]>()
  return {
    stopped: false,
    stop() { this.stopped = true },
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener])
    },
    fire(type: string) { for (const listener of listeners.get(type) ?? []) listener() },
  }
}

function fakeStream() {
  const track = fakeTrack()
  return {
    track,
    active: true,
    getAudioTracks: () => [track],
    getTracks: () => [track],
  }
}

/** Data and stop arrive later, as separate tasks, like WebKit's recorder. */
function fakeRecorder() {
  const recorder = {
    state: 'inactive' as RecordingState,
    mimeType: 'audio/mp4',
    ondataavailable: null as null | ((event: { data: Blob }) => void),
    onstop: null as null | (() => void),
    starts: 0,
    start() { recorder.state = 'recording'; recorder.starts += 1 },
    stop() { recorder.state = 'inactive' },
    /** Deliver what a stop() produces. */
    deliver(text = 'audio') {
      recorder.ondataavailable?.({ data: new Blob([text]) })
      recorder.onstop?.()
    },
  }
  return recorder
}

function harness(visibilityState: 'visible' | 'hidden' = 'visible') {
  const streams: ReturnType<typeof fakeStream>[] = []
  const recorders: ReturnType<typeof fakeRecorder>[] = []
  const visibilityListeners: Listener[] = []
  let tick: (() => void) | null = null
  const visibility = {
    visibilityState,
    addEventListener: (_type: string, listener: Listener) => { visibilityListeners.push(listener) },
    removeEventListener: (_type: string, listener: Listener) => {
      const index = visibilityListeners.indexOf(listener)
      if (index >= 0) visibilityListeners.splice(index, 1)
    },
  }
  const deps: ChunkedRecorderDeps = {
    getUserMedia: async () => {
      const stream = fakeStream()
      streams.push(stream)
      return stream as unknown as MediaStream
    },
    createRecorder: () => {
      const recorder = fakeRecorder()
      recorders.push(recorder)
      return recorder as unknown as MediaRecorder
    },
    pickMimeType: () => 'audio/mp4',
    visibility: visibility as unknown as ChunkedRecorderDeps['visibility'],
    setInterval: (callback) => { tick = callback; return 1 },
    clearInterval: () => { tick = null },
  }
  return {
    deps,
    streams,
    recorders,
    visibility,
    rotate: () => tick?.(),
    becomeVisible() {
      visibility.visibilityState = 'visible'
      for (const listener of [...visibilityListeners]) listener()
    },
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('chunked iPhone recorder', () => {
  it('TC-MOB-REC-01: Stop during a rotation waits for that rotation’s audio', async () => {
    const h = harness()
    const segments: Blob[] = []
    const recorder = await createChunkedRecorder(h.deps, (blob) => segments.push(blob), 15_000)

    h.rotate() // the 15 s cycle calls stop(); its data has not arrived yet
    let final: Blob | null | undefined
    void recorder.stop().then((blob) => { final = blob })
    await flush()
    expect(final).toBeUndefined()

    h.recorders[0].deliver('tail')
    await flush()
    expect(final?.size).toBe(4)
    expect(segments).toHaveLength(0)
    expect(h.streams[0].track.stopped).toBe(true)
  })

  it('TC-MOB-REC-02: a microphone taken while backgrounded is reopened on return', async () => {
    const h = harness()
    const onInterrupted = vi.fn()
    const onResumed = vi.fn()
    const segments: Blob[] = []
    const recorder = await createChunkedRecorder(h.deps, (blob) => segments.push(blob), 15_000, { onInterrupted, onResumed })

    // The app is backgrounded: WebKit ends the track and the recorder stops itself.
    h.visibility.visibilityState = 'hidden'
    h.streams[0].active = false
    h.recorders[0].state = 'inactive'
    h.streams[0].track.fire('ended')
    h.recorders[0].deliver('before lock')
    await flush()
    expect(onInterrupted).toHaveBeenCalledTimes(1)
    expect(segments).toHaveLength(1)
    expect(h.streams).toHaveLength(1)

    h.becomeVisible()
    await flush()
    expect(h.streams).toHaveLength(2)
    expect(h.recorders[1].state).toBe('recording')
    expect(onResumed).toHaveBeenCalledTimes(1)
    expect(recorder.stream).toBe(h.streams[1])

    // Later rotations come from the new recorder.
    h.rotate()
    h.recorders[1].deliver('after unlock')
    expect(segments).toHaveLength(2)

    const stopping = recorder.stop()
    h.recorders[1].deliver('end')
    expect((await stopping)?.size).toBe(3)
    expect(h.streams[1].track.stopped).toBe(true)
  })

  it('TC-MOB-REC-03: a muted track reports the gap without reopening anything', async () => {
    const h = harness()
    const onInterrupted = vi.fn()
    const onResumed = vi.fn()
    await createChunkedRecorder(h.deps, () => {}, 15_000, { onInterrupted, onResumed })
    h.streams[0].track.fire('mute')
    h.streams[0].track.fire('unmute')
    expect(onInterrupted).toHaveBeenCalledTimes(1)
    expect(onResumed).toHaveBeenCalledTimes(1)
    expect(h.streams).toHaveLength(1)
  })

  it('TC-MOB-REC-04: Stop while interrupted resolves at once and opens nothing new', async () => {
    const h = harness('visible')
    const recorder = await createChunkedRecorder(h.deps, () => {}, 15_000)
    h.visibility.visibilityState = 'hidden'
    h.recorders[0].state = 'inactive'
    h.streams[0].track.fire('ended')
    await expect(recorder.stop()).resolves.toBeNull()
    h.becomeVisible()
    await flush()
    expect(h.streams).toHaveLength(1)
  })

  it('TC-MOB-REC-05: a replaced recorder’s late stop never steals the final segment', async () => {
    const h = harness()
    const onStreamReplaced = vi.fn()
    const segments: string[] = []
    const recorder = await createChunkedRecorder(h.deps, (blob) => { void blob.text().then((text) => segments.push(text)) }, 15_000, { onStreamReplaced })

    // The track ends and the mic is reopened at once, before WebKit has
    // delivered the old recorder's stop.
    h.streams[0].active = false
    h.recorders[0].state = 'inactive'
    h.streams[0].track.fire('ended')
    await flush()
    expect(h.recorders).toHaveLength(2)
    expect(onStreamReplaced).toHaveBeenCalledWith(h.streams[1])

    let final: Blob | null | undefined
    void recorder.stop().then((blob) => { final = blob })
    await flush()

    h.recorders[0].deliver('old') // late stop from the replaced recorder
    await flush()
    expect(final).toBeUndefined()

    h.recorders[1].deliver('new tail')
    await flush()
    expect(await final!.text()).toBe('new tail')
    expect(segments).toEqual(['old'])
  })

  it('TC-MOB-REC-06: a second stop() (Retry save) hands over nothing new', async () => {
    const h = harness()
    const recorder = await createChunkedRecorder(h.deps, () => {}, 15_000)
    const first = recorder.stop()
    h.recorders[0].deliver('final')
    expect((await first)?.size).toBe(5)
    await expect(recorder.stop()).resolves.toBeNull()
  })
})
