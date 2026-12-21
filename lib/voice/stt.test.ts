import { describe, expect, it } from 'vitest'

import {
  getOpenAITranscriptionConfig,
  MAX_STT_AUDIO_BYTES,
  sanitizeTranscriptionHint,
  validateAudioUploadSize,
} from './stt'

describe('voice stt helpers', () => {
  it('reads OpenAI transcription config with defaults', () => {
    expect(getOpenAITranscriptionConfig({
      OPENAI_API_KEY: 'sk-test',
    } as unknown as NodeJS.ProcessEnv)).toEqual({
      apiKey: 'sk-test',
      model: 'gpt-4o-mini-transcribe',
    })
  })

  it('returns null without an OpenAI API key', () => {
    expect(getOpenAITranscriptionConfig({} as unknown as NodeJS.ProcessEnv)).toBeNull()
  })

  it('compacts and caps browser transcript hints', () => {
    expect(sanitizeTranscriptionHint('  review \n my   calendar  ')).toBe('review my calendar')
    expect(sanitizeTranscriptionHint('a'.repeat(1200))).toHaveLength(800)
  })

  it('validates audio upload size bounds', () => {
    expect(validateAudioUploadSize(1)).toBe(true)
    expect(validateAudioUploadSize(MAX_STT_AUDIO_BYTES)).toBe(true)
    expect(validateAudioUploadSize(0)).toBe(false)
    expect(validateAudioUploadSize(MAX_STT_AUDIO_BYTES + 1)).toBe(false)
  })
})
