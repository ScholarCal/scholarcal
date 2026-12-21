import { describe, expect, it } from 'vitest'
import {
  TARGET_SAMPLE_RATE,
  downsample,
  encodeForTranscription,
  floatTo16BitPcm,
  pcmToBase64,
} from './pcm'

describe('floatTo16BitPcm', () => {
  it('TC-PCM-1: silence stays silent and full scale reaches the rails', () => {
    expect(Array.from(floatTo16BitPcm(new Float32Array([0])))).toEqual([0])
    expect(floatTo16BitPcm(new Float32Array([1]))[0]).toBe(32767)
    expect(floatTo16BitPcm(new Float32Array([-1]))[0]).toBe(-32768)
  })

  it('TC-PCM-2: the two sides of the range scale by their own limits', () => {
    // Scaling both by 32768 would wrap the loudest positive sample to -32768 —
    // a full-scale click on every peak.
    expect(floatTo16BitPcm(new Float32Array([0.999999]))[0]).toBeGreaterThan(0)
    expect(floatTo16BitPcm(new Float32Array([1]))[0]).not.toBe(-32768)
  })

  it('TC-PCM-3: samples beyond the range clip rather than wrap', () => {
    expect(floatTo16BitPcm(new Float32Array([1.8]))[0]).toBe(32767)
    expect(floatTo16BitPcm(new Float32Array([-2.5]))[0]).toBe(-32768)
  })

  it('TC-PCM-4: length is preserved', () => {
    expect(floatTo16BitPcm(new Float32Array(512))).toHaveLength(512)
    expect(floatTo16BitPcm(new Float32Array(0))).toHaveLength(0)
  })
})

describe('downsample', () => {
  it('TC-PCM-5: 48kHz to 16kHz keeps one sample in three', () => {
    const input = new Float32Array([0, 0.3, 0.6, 1, 0.7, 0.4])
    const output = downsample(input, 48_000, 16_000)
    expect(output).toHaveLength(2)
  })

  it('TC-PCM-6: it averages the window rather than dropping samples', () => {
    // Picking the nearest sample aliases high frequencies into the speech band.
    const input = new Float32Array([0, 0.6, 0.9])
    const output = downsample(input, 48_000, 16_000)
    expect(output[0]).toBeCloseTo((0 + 0.6 + 0.9) / 3, 5)
  })

  it('TC-PCM-7: a rate at or below the target passes straight through', () => {
    const input = new Float32Array([0.1, 0.2])
    expect(downsample(input, 16_000, 16_000)).toBe(input)
    expect(downsample(input, 8_000, 16_000)).toBe(input)
  })

  it('TC-PCM-8: nonsense rates yield nothing rather than dividing by zero', () => {
    expect(downsample(new Float32Array([1, 2]), 0, 16_000)).toHaveLength(0)
    expect(downsample(new Float32Array([1, 2]), 48_000, 0)).toHaveLength(0)
    expect(downsample(new Float32Array([1, 2]), Number.NaN, 16_000)).toHaveLength(0)
  })
})

describe('encodeForTranscription', () => {
  it('TC-PCM-9: a second of 48kHz audio becomes exactly a second at 16kHz', () => {
    const encoded = encodeForTranscription(new Float32Array(48_000), 48_000)
    expect(encoded).toHaveLength(TARGET_SAMPLE_RATE)
  })

  it('TC-PCM-10: a steady tone survives the round trip at roughly its level', () => {
    const half = new Float32Array(4800).fill(0.5)
    const encoded = encodeForTranscription(half, 48_000)
    expect(encoded[0]).toBeGreaterThan(16000)
    expect(encoded[0]).toBeLessThan(16600)
  })
})

describe('pcmToBase64', () => {
  it('TC-PCM-11: encodes without blowing the argument limit on real frame sizes', () => {
    // A second of 16kHz audio is 32,000 bytes — spreading that into
    // String.fromCharCode throws, which is why this chunks.
    const encoded = pcmToBase64(new Int16Array(TARGET_SAMPLE_RATE))
    expect(typeof encoded).toBe('string')
    expect(encoded.length).toBeGreaterThan(0)
  })

  it('TC-PCM-12: round-trips to the same bytes', () => {
    const pcm = new Int16Array([0, 1, -1, 32767, -32768])
    const bytes = Uint8Array.from(atob(pcmToBase64(pcm)), (c) => c.charCodeAt(0))
    expect(new Int16Array(bytes.buffer)).toEqual(pcm)
  })

  it('TC-PCM-13: an empty buffer is an empty string, not a throw', () => {
    expect(pcmToBase64(new Int16Array(0))).toBe('')
  })
})
