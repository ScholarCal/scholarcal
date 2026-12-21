import { encodeForTranscription } from './pcm'

/**
 * A second listener on the microphone, for live transcription.
 *
 * The meeting recorder already holds a MediaStream and feeds it to a
 * MediaRecorder for the 60-second segments that are the durable record. This
 * taps the *same* stream with the Web Audio API and emits 16 kHz PCM frames for
 * the streaming transcriber, so the microphone is opened once and the two paths
 * cannot disagree about what was said.
 *
 * Everything here is best-effort. If the browser has no usable audio graph, or
 * the context refuses to start, the tap reports that it could not run and the
 * recording proceeds exactly as it did before — the live text is a bonus, never
 * a prerequisite.
 */

export type PcmTap = {
  /** Releases the audio graph. The caller still owns the MediaStream. */
  stop: () => Promise<void>
}

/**
 * ScriptProcessor is deprecated and runs on the main thread, but AudioWorklet
 * needs a module fetched over HTTP — which is awkward from a Capacitor bundle
 * and fails silently on some WKWebView builds. A 4096-frame buffer is about
 * 85 ms at 48 kHz: small enough to keep latency under the transcriber's own,
 * large enough not to starve the main thread on an older phone.
 */
const BUFFER_SIZE = 4096

type AudioContextConstructor = typeof AudioContext

function resolveAudioContext(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null
  const scoped = window as unknown as {
    AudioContext?: AudioContextConstructor
    webkitAudioContext?: AudioContextConstructor
  }
  return scoped.AudioContext ?? scoped.webkitAudioContext ?? null
}

export function pcmTapSupported(): boolean {
  return resolveAudioContext() !== null
}

/**
 * Starts emitting PCM frames from `stream`.
 *
 * Returns null rather than throwing when the audio graph cannot be built: the
 * caller is in the middle of starting a recording, and a live-transcription
 * problem must not surface as a recording failure.
 */
export async function startPcmTap(
  stream: MediaStream,
  onFrame: (pcm: Int16Array) => void,
): Promise<PcmTap | null> {
  const Context = resolveAudioContext()
  if (!Context) return null

  let context: AudioContext
  try {
    // Asking for 16 kHz directly avoids resampling where the device allows it.
    // Many do not honour it, so everything downstream reads the rate the
    // context actually chose rather than the one requested.
    context = new Context({ sampleRate: 16_000 })
  } catch {
    try {
      context = new Context()
    } catch {
      return null
    }
  }

  try {
    // iOS starts contexts suspended until a gesture; recording begins on a tap,
    // so this resolves — but a refusal must not take the recording with it.
    if (context.state === 'suspended') await context.resume().catch(() => undefined)

    const source = context.createMediaStreamSource(stream)
    const processor = context.createScriptProcessor(BUFFER_SIZE, 1, 1)

    processor.onaudioprocess = (event) => {
      const input = event.inputBuffer.getChannelData(0)
      const pcm = encodeForTranscription(input, context.sampleRate)
      if (pcm.length > 0) onFrame(pcm)
    }

    source.connect(processor)
    // ScriptProcessor only runs while connected to a destination. A zero-gain
    // node is the sink: connecting straight to the speakers would play the
    // microphone back into the room and feed the recording its own echo.
    const mute = context.createGain()
    mute.gain.value = 0
    processor.connect(mute)
    mute.connect(context.destination)

    return {
      stop: async () => {
        processor.onaudioprocess = null
        try {
          source.disconnect()
          processor.disconnect()
          mute.disconnect()
        } catch {
          // Already torn down by a context that closed underneath us.
        }
        await context.close().catch(() => undefined)
      },
    }
  } catch {
    await context.close().catch(() => undefined)
    return null
  }
}
