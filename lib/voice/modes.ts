export type VoiceModeDefinition = {
  mode: 'transcribe' | 'conversation'
  label: string
  description: string
}

export const VOICE_MODE_DEFINITIONS: VoiceModeDefinition[] = [
  {
    mode: 'transcribe',
    label: 'Voice Note',
    description: 'Capture speech, clean it up, then review before sending.',
  },
  {
    mode: 'conversation',
    label: 'Voice Chat',
    description: 'Capture speech and send it straight into the assistant flow.',
  },
]
