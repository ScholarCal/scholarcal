import { describe, expect, it } from 'vitest'
import { normalizeVoiceTranscript } from './parser'

describe('voice transcript normalization', () => {
  it('removes wake words and normalizes meridiem time phrases', () => {
    expect(normalizeVoiceTranscript('Hey ScholarCal schedule chemistry tomorrow at three thirty p m').normalized)
      .toBe('Schedule chemistry tomorrow at 3:30 pm')
  })

  it('normalizes military-style hundred time phrases', () => {
    expect(normalizeVoiceTranscript('schedule lab on friday at fifteen hundred').normalized)
      .toBe('Schedule lab on friday at 15:00')
    expect(normalizeVoiceTranscript('schedule lab on friday at three hundred pm').normalized)
      .toBe('Schedule lab on friday at 3:00 pm')
  })

  it('normalizes spoken durations into numeric values', () => {
    expect(normalizeVoiceTranscript('block out an hour and a half for writing').normalized)
      .toBe('Block out 1.5 hours for writing')
    expect(normalizeVoiceTranscript('set a focus block for forty five minutes').normalized)
      .toBe('Set a focus block for 45 minutes')
  })

  it('normalizes spoken month ordinals and named times', () => {
    expect(normalizeVoiceTranscript('remind me about finals review on march twenty first at noon').normalized)
      .toBe('Remind me about finals review on march 21 at 12 pm')
  })

  it('preserves punctuation dictation in the cleaned transcript', () => {
    expect(normalizeVoiceTranscript('email sam comma can we meet tomorrow question mark').normalized)
      .toBe('Email sam, can we meet tomorrow?')
  })
})
