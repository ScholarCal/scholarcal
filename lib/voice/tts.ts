export const MAX_TTS_CHARACTERS = 1800

export type ElevenLabsConfig = {
  apiKey: string
  voiceId: string
  modelId?: string
  outputFormat?: string
}

export function sanitizeSpeechText(input: string, maxCharacters: number = MAX_TTS_CHARACTERS): string {
  const compact = input.replace(/\s+/g, ' ').trim()
  if (!compact) return ''
  return compact.slice(0, maxCharacters)
}

export function getElevenLabsConfig(env: NodeJS.ProcessEnv = process.env): ElevenLabsConfig | null {
  const apiKey = env.ELEVENLABS_API_KEY?.trim()
  const voiceId = env.ELEVENLABS_VOICE_ID?.trim()

  if (!apiKey || !voiceId) {
    return null
  }

  const modelId = env.ELEVENLABS_MODEL_ID?.trim()
  const outputFormat = env.ELEVENLABS_OUTPUT_FORMAT?.trim()

  return {
    apiKey,
    voiceId,
    ...(modelId ? { modelId } : {}),
    ...(outputFormat ? { outputFormat } : {}),
  }
}
