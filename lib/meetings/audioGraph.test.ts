import { describe, expect, it, vi } from 'vitest'

import { averageLevel, buildMeetingAudioGraph } from './audioGraph'

/**
 * A fake AudioContext that records how the graph is wired.
 *
 * The bug was a wiring mistake — the analyser was fed from a stream that had
 * left the context and come back — so the connections are what these assert.
 */
function fakeContext() {
  const connections: Array<[string, string]> = []
  const sourcesFrom: MediaStream[] = []

  const node = (name: string) => ({
    name,
    connect: (target: any) => { connections.push([name, target.name]) },
  })

  const destinationStream = { id: 'mixed-destination' } as unknown as MediaStream

  const context: any = {
    name: 'context',
    closed: false,
    state: 'running',
    resume: vi.fn(async () => { context.state = 'running' }),
    createAnalyser: () => ({ ...node('analyser'), fftSize: 0, frequencyBinCount: 4, getByteFrequencyData: vi.fn() }),
    createMediaStreamSource: (stream: MediaStream) => {
      sourcesFrom.push(stream)
      return node(stream === MIC ? 'micSource' : 'systemSource')
    },
    createMediaStreamDestination: () => ({ ...node('destinationNode'), stream: destinationStream }),
    close: vi.fn(async () => { context.closed = true }),
  }

  return { context, connections, sourcesFrom, destinationStream }
}

const MIC_TRACK = { stop: vi.fn() }
const MIC = { id: 'mic', getAudioTracks: () => [MIC_TRACK], getTracks: () => [MIC_TRACK] } as unknown as MediaStream
function systemStream(trackCount = 1) {
  const tracks = Array.from({ length: trackCount }, () => ({ stop: vi.fn() }))
  return { id: 'system', getAudioTracks: () => tracks, getTracks: () => tracks } as unknown as MediaStream
}

describe('mic and system audio mixed', () => {
  it('TC-AG-01: the analyser is fed from the sources, never from the mixed stream', async () => {
    // The defect. `createMediaStreamSource(destination.stream)` on the context
    // that produced that stream reads silence, so the recorder encoded audio
    // while the level meter saw nothing and every chunk was discarded.
    const fake = fakeContext()
    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(),
      createContext: () => fake.context as unknown as AudioContext,
    })

    expect(fake.connections).toContainEqual(['micSource', 'analyser'])
    expect(fake.connections).toContainEqual(['systemSource', 'analyser'])
    expect(fake.sourcesFrom).not.toContain(fake.destinationStream)
    expect(graph.mixedSystemAudio).toBe(true)
  })

  it('TC-AG-02: the recorder still gets the mixed stream', async () => {
    const fake = fakeContext()
    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(),
      createContext: () => fake.context as unknown as AudioContext,
    })
    expect(graph.recordingStream).toBe(fake.destinationStream)
    expect(fake.connections).toContainEqual(['micSource', 'destinationNode'])
    expect(fake.connections).toContainEqual(['systemSource', 'destinationNode'])
  })

  it('TC-AG-03: nothing is routed to the speakers', async () => {
    // Connecting to context.destination would play the meeting back into the room.
    const fake = fakeContext()
    await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(),
      createContext: () => fake.context as unknown as AudioContext,
    })
    expect(fake.connections.map(([, target]) => target)).not.toContain('context')
  })
})

describe('microphone only', () => {
  it('TC-AG-04: records the raw stream and still analyses it', async () => {
    const fake = fakeContext()
    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: null,
      createContext: () => fake.context as unknown as AudioContext,
    })
    expect(graph.recordingStream).toBe(MIC)
    expect(graph.mixedSystemAudio).toBe(false)
    expect(fake.connections).toContainEqual(['micSource', 'analyser'])
  })

  it('TC-AG-05: a system stream with no audio tracks is not treated as system audio', async () => {
    // getDisplayMedia can return video only when the user picks a window that
    // shares no audio; mixing an empty stream would gain nothing.
    const fake = fakeContext()
    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(0),
      createContext: () => fake.context as unknown as AudioContext,
    })
    expect(graph.mixedSystemAudio).toBe(false)
    expect(graph.recordingStream).toBe(MIC)
  })
})

describe('teardown', () => {
  it('TC-AG-06: disposing closes the context and stops the system tracks', async () => {
    const fake = fakeContext()
    const system = systemStream()
    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: system,
      createContext: () => fake.context as unknown as AudioContext,
    })
    graph.dispose()
    expect(fake.context.close).toHaveBeenCalled()
    expect(system.getTracks().every((t: any) => t.stop.mock.calls.length > 0)).toBe(true)
  })
})

describe('level reading', () => {
  it('TC-AG-07: averages the frequency bins', () => {
    const analyser = {
      frequencyBinCount: 4,
      getByteFrequencyData: (buffer: Uint8Array) => { buffer.set([0, 10, 20, 30]) },
    } as unknown as AnalyserNode
    expect(averageLevel(analyser, new Uint8Array(4))).toBe(15)
  })

  it('TC-AG-08: an empty buffer reads as zero rather than NaN', () => {
    // NaN >= threshold is false, so this would silently mean "always silent".
    const analyser = { getByteFrequencyData: () => {} } as unknown as AnalyserNode
    expect(averageLevel(analyser, new Uint8Array(0))).toBe(0)
  })
})

describe('a context that will not run', () => {
  // A MediaStreamAudioDestination on a suspended context emits digital silence:
  // a live track, correctly timed, every sample zero. Chrome starts contexts
  // suspended and only resumes them near a user gesture — which the microphone
  // and screen-share prompts consume.
  it('TC-AG-09: resumes before anything is recorded', async () => {
    const fake = fakeContext()
    fake.context.state = 'suspended'
    await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(),
      createContext: () => fake.context as unknown as AudioContext,
    })
    expect(fake.context.resume).toHaveBeenCalled()
  })

  it('TC-AG-10: abandons the mix rather than recording silence', async () => {
    const fake = fakeContext()
    fake.context.state = 'suspended'
    fake.context.resume = vi.fn(async () => { /* refused: gesture consumed */ })

    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(),
      createContext: () => fake.context as unknown as AudioContext,
    })

    // Raw microphone, which never passes through the context.
    expect(graph.recordingStream).toBe(MIC)
    expect(graph.mixedSystemAudio).toBe(false)
    expect(graph.degradedToMicOnly).toBe(true)
  })

  it('TC-AG-11: a healthy mix is not reported as degraded', async () => {
    const fake = fakeContext()
    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(),
      createContext: () => fake.context as unknown as AudioContext,
    })
    expect(graph.degradedToMicOnly).toBe(false)
    expect(graph.recordingStream).toBe(fake.destinationStream)
  })
})

describe('releasing hardware and bounded startup (MTG-021, MTG-024)', () => {
  it('TC-AG-12: disposing a mixed graph also stops the microphone', async () => {
    MIC_TRACK.stop.mockClear()
    const fake = fakeContext()
    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(),
      createContext: () => fake.context as unknown as AudioContext,
    })
    expect(graph.mixedSystemAudio).toBe(true)
    graph.dispose()
    expect(MIC_TRACK.stop).toHaveBeenCalled()
  })

  it('TC-AG-13: a resume that never settles degrades to the microphone instead of hanging', async () => {
    const fake = fakeContext()
    fake.context.state = 'suspended'
    fake.context.resume = vi.fn(() => new Promise(() => {}))
    const graph = await buildMeetingAudioGraph({
      micStream: MIC,
      systemStream: systemStream(),
      createContext: () => fake.context as unknown as AudioContext,
      resumeTimeoutMs: 5,
    })
    expect(graph.degradedToMicOnly).toBe(true)
    expect(graph.recordingStream).toBe(MIC)
  })
})
