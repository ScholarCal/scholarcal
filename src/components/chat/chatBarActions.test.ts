import { describe, expect, it } from 'vitest'
import {
  getMeetingRecorderAction,
  getPrimaryChatAction,
  shouldAutoSubmitVoiceCapture,
  shouldUseSpokenReply,
} from './chatBarActions'

describe('chat bar actions', () => {
  it('uses send only when the text input has content', () => {
    expect(getPrimaryChatAction('Schedule chemistry at 3')).toBe('send')
    expect(getPrimaryChatAction('   ')).toBe('voice_mode')
    expect(getPrimaryChatAction('')).toBe('voice_mode')
  })

  it('keeps voice note transcription-only', () => {
    expect(shouldAutoSubmitVoiceCapture('voice_note')).toBe(false)
    expect(shouldUseSpokenReply('voice_note')).toBe(false)
  })

  it('reserves auto-submit and spoken replies for voice mode', () => {
    expect(shouldAutoSubmitVoiceCapture('voice_mode')).toBe(true)
    expect(shouldUseSpokenReply('voice_mode')).toBe(true)
  })

  it('toggles the meeting recorder action by recording state', () => {
    expect(getMeetingRecorderAction(false)).toBe('start_recording')
    expect(getMeetingRecorderAction(true)).toBe('stop_recording')
  })
})
