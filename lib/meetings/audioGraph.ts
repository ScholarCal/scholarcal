/**
 * Assembling the Web Audio graph a meeting recording runs on.
 *
 * Two things need the captured audio: the MediaRecorder, which encodes it, and
 * an AnalyserNode, which decides whether the chunk contains speech and is worth
 * uploading. Wiring those two up is where the recording broke.
 *
 * When both a microphone and system audio were captured, the page mixed them
 * through a MediaStreamAudioDestinationNode and handed `destination.stream` to
 * the recorder — correct, and that stream carries real audio. It then built the
 * analyser with `createMediaStreamSource(destination.stream)` **on the same
 * AudioContext**. Routing a destination node's stream back into a source node of
 * the context that produced it does not reliably carry signal; the analyser read
 * silence while the recorder encoded sound.
 *
 * Since the silence reading is what gates uploads, every chunk was discarded. A
 * 23-minute recording on 2026-08-23 cycled 19 chunks, skipped all 19, and
 * uploaded only the final 3.4-second flush, which was too short to transcribe.
 * Nothing was wrong with the microphone.
 *
 * The fix is to stop round-tripping. The analyser is fed from the same source
 * nodes that feed the mix, so it observes exactly what the recorder encodes and
 * never depends on a stream leaving and re-entering the context.
 *
 * The second, worse failure is a suspended context. A MediaStreamAudioDestination
 * belonging to a context that is not running emits digital silence: a live track,
 * correctly timed, every sample zero. The recorder encodes it happily and the
 * duration checks out, so nothing downstream can tell it apart from a quiet room.
 *
 * Chrome starts an AudioContext suspended and will only resume it near a user
 * gesture — and the getDisplayMedia and getUserMedia permission prompts consume
 * the gesture that started the recording. The old code created the MediaRecorder
 * from the mixed stream first and attempted the resume afterwards, so a refused
 * resume meant an entire recording of silence. Recording the microphone alone
 * never had this problem, because the raw capture stream does not pass through a
 * context at all.
 *
 * So: the context is resumed and verified before anything is recorded, and if it
 * cannot be made to run the mix is abandoned for the raw microphone. Losing the
 * computer's audio is a worse recording; recording silence is no recording.
 */

export type AudioGraphInput = {
  micStream: MediaStream
  /** Tab or desktop audio, when the user granted it. */
  systemStream?: MediaStream | null
  /** Injectable for tests; defaults to the browser's AudioContext. */
  createContext?: () => AudioContext
  /**
   * How long to wait for `resume()`. Without a gesture it can stay pending
   * forever, which used to hang Start on "starting" (MTG-024).
   */
  resumeTimeoutMs?: number
}

const DEFAULT_RESUME_TIMEOUT_MS = 1_500

async function resumeWithin(context: AudioContext, timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.resolve().then(() => context.resume()).catch(() => { /* checked by the caller */ }),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs) }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Stop every track a graph owns. The microphone is included: when the mix
 * recorded the destination stream, stopping only that stream left the real
 * microphone open after Stop, with the OS indicator still lit (MTG-021).
 */
function stopTracks(...streams: Array<MediaStream | null | undefined>): void {
  for (const stream of streams) {
    try { stream?.getTracks().forEach((track) => track.stop()) } catch { /* already gone */ }
  }
}

export type MeetingAudioGraph = {
  /** The stream to hand to MediaRecorder. */
  recordingStream: MediaStream
  /** Observes the same audio the recorder encodes. */
  analyser: AnalyserNode
  context: AudioContext
  /** True when system audio was mixed in alongside the microphone. */
  mixedSystemAudio: boolean
  /**
   * Set when a mix was wanted but the context would not run, so the graph fell
   * back to the raw microphone. The caller tells the user.
   */
  degradedToMicOnly: boolean
  dispose: () => void
}

/**
 * Build the graph.
 *
 * Both shapes end with the analyser hanging off the source nodes:
 *
 *   mic ─┬─▶ destination ─▶ (recorder)      mic ─┬─▶ (recorder, raw stream)
 *   sys ─┤                                       │
 *        └─▶ analyser                            └─▶ analyser
 */
export async function buildMeetingAudioGraph(input: AudioGraphInput): Promise<MeetingAudioGraph> {
  const context = (input.createContext ?? (() => new AudioContext()))()

  // Before anything is wired, not after the recorder exists. A context that is
  // not running produces silence through its destination node, and that silence
  // is indistinguishable from a quiet room everywhere downstream.
  if (context.state === 'suspended') {
    await resumeWithin(context, input.resumeTimeoutMs ?? DEFAULT_RESUME_TIMEOUT_MS)
  }
  const contextRunning = context.state === 'running'

  const analyser = context.createAnalyser()
  analyser.fftSize = 2048

  const micSource = context.createMediaStreamSource(input.micStream)
  const systemTracks = input.systemStream?.getAudioTracks() ?? []
  const hasSystemAudio = systemTracks.length > 0

  // The analyser is a sink; it never feeds context.destination, so nothing here
  // is played back to the user.
  micSource.connect(analyser)

  // Mic-only records the raw capture stream: no mixing means no reason to send it
  // through the graph, and it is then immune to the context's state entirely.
  // The same applies when a mix was wanted but the context will not run — a
  // recording without the computer's audio beats a recording of nothing.
  if (!hasSystemAudio || !contextRunning) {
    return {
      recordingStream: input.micStream,
      analyser,
      context,
      mixedSystemAudio: false,
      degradedToMicOnly: hasSystemAudio && !contextRunning,
      dispose: () => {
        stopTracks(input.micStream, input.systemStream)
        try { void context.close().catch(() => {}) } catch { /* already closed */ }
      },
    }
  }

  const systemSource = context.createMediaStreamSource(input.systemStream as MediaStream)
  systemSource.connect(analyser)

  const destination = context.createMediaStreamDestination()
  micSource.connect(destination)
  systemSource.connect(destination)

  return {
    recordingStream: destination.stream,
    analyser,
    context,
    mixedSystemAudio: true,
    degradedToMicOnly: false,
    dispose: () => {
      stopTracks(input.micStream, input.systemStream)
      try { void context.close().catch(() => {}) } catch { /* already closed */ }
    },
  }
}

/**
 * Average frequency-bin energy, the number the silence threshold is compared to.
 *
 * Extracted so the reading and the threshold can be tested against each other
 * rather than each being asserted in isolation.
 */
export function averageLevel(analyser: AnalyserNode, buffer: Uint8Array): number {
  analyser.getByteFrequencyData(buffer as Uint8Array<ArrayBuffer>)
  if (buffer.length === 0) return 0
  let total = 0
  for (const value of buffer) total += value
  return total / buffer.length
}
