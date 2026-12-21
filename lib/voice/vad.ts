/**
 * Energy-based Voice Activity Detection (VAD) using Web Audio API.
 * Detects when the user stops speaking by monitoring audio RMS levels.
 */

export type VADOptions = {
  /** RMS threshold below which audio is considered silence (default 0.01) */
  silenceThreshold?: number
  /** Duration of continuous silence (ms) before triggering speech end (default 1500) */
  silenceDuration?: number
  /** Called when silence is detected after speech */
  onSpeechEnd: () => void
  /** Called when speech resumes after silence */
  onSpeechStart?: () => void
}

export type VADProcessor = {
  /** Feed audio data for analysis */
  processAudioFrame: (data: Float32Array) => void
  /** Reset the silence timer */
  reset: () => void
  /** Clean up resources */
  destroy: () => void
}

export function createVADProcessor(options: VADOptions): VADProcessor {
  const threshold = options.silenceThreshold ?? 0.01
  const silenceDuration = options.silenceDuration ?? 1500

  let isSpeaking = false
  let silenceStart: number | null = null
  let destroyed = false

  function computeRMS(data: Float32Array): number {
    let sum = 0
    for (let i = 0; i < data.length; i++) {
      sum += data[i] * data[i]
    }
    return Math.sqrt(sum / data.length)
  }

  function processAudioFrame(data: Float32Array): void {
    if (destroyed) return

    const rms = computeRMS(data)

    if (rms >= threshold) {
      // Speech detected
      silenceStart = null
      if (!isSpeaking) {
        isSpeaking = true
        options.onSpeechStart?.()
      }
    } else if (isSpeaking) {
      // Below threshold while speaking — track silence duration
      if (silenceStart === null) {
        silenceStart = Date.now()
      } else if (Date.now() - silenceStart >= silenceDuration) {
        // Silence long enough — speech ended
        isSpeaking = false
        silenceStart = null
        options.onSpeechEnd()
      }
    }
  }

  function reset(): void {
    isSpeaking = false
    silenceStart = null
  }

  function destroy(): void {
    destroyed = true
    reset()
  }

  return { processAudioFrame, reset, destroy }
}
