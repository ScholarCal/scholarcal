import { postForm } from './api'
import { audioFileExtension } from './audioRecorder'

type TranscribeResponse = {
  transcript?: string
  normalized?: string
  degraded?: boolean
}

/** Sends recorded dictation audio to the server and returns the transcript text. */
export async function transcribeAudio(audio: Blob): Promise<string> {
  const mimeType = audio.type || 'audio/mp4'
  const formData = new FormData()
  formData.set('audio', new File([audio], `voice-capture.${audioFileExtension(mimeType)}`, { type: mimeType }))
  const data = await postForm<TranscribeResponse>('/api/voice/transcribe', formData)
  const transcript = (data.normalized || data.transcript || '').trim()
  if (!transcript) throw new Error('I could not hear anything in that recording. Try again closer to the microphone.')
  return transcript
}
