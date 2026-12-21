import { describe, expect, it } from 'vitest'
import { getElevenLabsConfig, MAX_TTS_CHARACTERS, sanitizeSpeechText } from './tts'

describe('voice tts helpers', () => {
  it('compacts whitespace before sending text to speech', () => {
    expect(sanitizeSpeechText('  Hello\n\n  calendar   world  ')).toBe('Hello calendar world')
  })

  it('caps speech payload length', () => {
    const oversized = 'a'.repeat(MAX_TTS_CHARACTERS + 100)
    expect(sanitizeSpeechText(oversized)).toHaveLength(MAX_TTS_CHARACTERS)
  })

  it('requires both elevenlabs key and voice id', () => {
    expect(getElevenLabsConfig({ ELEVENLABS_API_KEY: 'key-only' } as NodeJS.ProcessEnv)).toBeNull()
    expect(getElevenLabsConfig({ ELEVENLABS_VOICE_ID: 'voice-only' } as NodeJS.ProcessEnv)).toBeNull()
  })

  it('returns optional config fields when provided', () => {
    expect(getElevenLabsConfig({
      ELEVENLABS_API_KEY: 'key',
      ELEVENLABS_VOICE_ID: 'voice',
      ELEVENLABS_MODEL_ID: 'model',
      ELEVENLABS_OUTPUT_FORMAT: 'mp3_44100_128',
    } as NodeJS.ProcessEnv)).toEqual({
      apiKey: 'key',
      voiceId: 'voice',
      modelId: 'model',
      outputFormat: 'mp3_44100_128',
    })
  })
})
