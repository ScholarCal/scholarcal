export const MAX_STT_AUDIO_BYTES = 12 * 1024 * 1024

export type OpenAITranscriptionConfig = {
  apiKey: string
  model: string
  language?: string
  prompt?: string
}

export function getOpenAITranscriptionConfig(env: NodeJS.ProcessEnv = process.env): OpenAITranscriptionConfig | null {
  const apiKey = env.OPENAI_API_KEY?.trim()
  if (!apiKey) return null

  const model = env.OPENAI_STT_MODEL?.trim() || 'gpt-4o-mini-transcribe'
  const language = env.OPENAI_STT_LANGUAGE?.trim()
  const prompt = env.OPENAI_STT_PROMPT?.trim()

  return {
    apiKey,
    model,
    ...(language ? { language } : {}),
    ...(prompt ? { prompt } : {}),
  }
}

export function sanitizeTranscriptionHint(input: string, maxCharacters = 800): string {
  return input.replace(/\s+/g, ' ').trim().slice(0, maxCharacters)
}

export function validateAudioUploadSize(size: number, maxBytes = MAX_STT_AUDIO_BYTES): boolean {
  return Number.isFinite(size) && size > 0 && size <= maxBytes
}
