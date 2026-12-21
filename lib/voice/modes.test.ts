import { describe, expect, it } from 'vitest'
import { VOICE_MODE_DEFINITIONS } from './modes'

describe('voice mode definitions', () => {
  it('exposes two distinct voice buttons', () => {
    expect(VOICE_MODE_DEFINITIONS).toHaveLength(2)
    expect(new Set(VOICE_MODE_DEFINITIONS.map((mode) => mode.mode))).toEqual(new Set(['transcribe', 'conversation']))
    expect(new Set(VOICE_MODE_DEFINITIONS.map((mode) => mode.label)).size).toBe(2)
  })
})
