/**
 * Turning the microphone's float audio into what a streaming transcriber wants.
 *
 * Scribe v2 Realtime takes 16 kHz signed 16-bit PCM. The Web Audio API hands us
 * 32-bit floats in [-1, 1] at whatever rate the device's audio hardware runs —
 * typically 48 kHz on iOS. Both conversions happen on every audio frame, so
 * they are kept pure and covered: a sign error or an off-by-one in the
 * resampler is inaudible in a unit test but turns a transcript into noise.
 */

/** What Scribe v2 Realtime expects. */
export const TARGET_SAMPLE_RATE = 16_000

/**
 * Float samples in [-1, 1] to signed 16-bit.
 *
 * The asymmetry is deliberate and not a rounding slip: two's-complement 16-bit
 * runs from -32768 to +32767, so the negative side scales by 32768 and the
 * positive by 32767. Scaling both by the same number either clips the loudest
 * positive samples or wastes the bottom of the range.
 */
export function floatTo16BitPcm(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length)
  for (let i = 0; i < input.length; i += 1) {
    // A sample outside [-1, 1] is not impossible — gain and mixing can overshoot
    // — and wrapping it would read as a loud click.
    const sample = Math.max(-1, Math.min(1, input[i]))
    output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
  }
  return output
}

/**
 * Resamples to a lower rate by averaging each source window.
 *
 * Averaging rather than picking the nearest sample: dropping samples aliases
 * high frequencies down into the speech band, which a transcriber hears as
 * hiss. A box average is a crude low-pass, but it is cheap enough to run on
 * every frame on a phone and good enough for speech.
 */
export function downsample(input: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (!Number.isFinite(inputRate) || !Number.isFinite(outputRate) || inputRate <= 0 || outputRate <= 0) {
    return new Float32Array(0)
  }
  // Already at or below the target: upsampling would invent detail that is not
  // there, so the audio is passed through and the caller declares its real rate.
  if (outputRate >= inputRate) return input

  const ratio = inputRate / outputRate
  const outputLength = Math.floor(input.length / ratio)
  const output = new Float32Array(outputLength)

  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio)
    const end = Math.min(input.length, Math.floor((i + 1) * ratio))
    let total = 0
    let count = 0
    for (let j = start; j < end; j += 1) {
      total += input[j]
      count += 1
    }
    output[i] = count > 0 ? total / count : 0
  }
  return output
}

/** The whole conversion, as one step: device float audio to Scribe's PCM. */
export function encodeForTranscription(input: Float32Array, inputRate: number): Int16Array {
  return floatTo16BitPcm(downsample(input, inputRate, TARGET_SAMPLE_RATE))
}

/**
 * Base64 for the socket, which carries text frames.
 *
 * Chunked because `String.fromCharCode(...bytes)` on a whole buffer blows the
 * argument limit and throws — a second of 16 kHz audio is already 32,000 bytes.
 */
export function pcmToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}
