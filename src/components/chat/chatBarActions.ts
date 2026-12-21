export type PrimaryChatAction = 'send' | 'voice_mode'
export type VoiceCaptureAction = 'voice_note' | 'voice_mode'
export type MeetingRecorderAction = 'start_recording' | 'stop_recording'

export function getPrimaryChatAction(inputValue: string): PrimaryChatAction {
  return inputValue.trim().length > 0 ? 'send' : 'voice_mode'
}

export function shouldAutoSubmitVoiceCapture(action: VoiceCaptureAction): boolean {
  return action === 'voice_mode'
}

export function shouldUseSpokenReply(action: VoiceCaptureAction): boolean {
  return action === 'voice_mode'
}

export function getMeetingRecorderAction(isRecording: boolean): MeetingRecorderAction {
  return isRecording ? 'stop_recording' : 'start_recording'
}
