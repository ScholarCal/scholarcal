import { describe, expect, it } from 'vitest'

import { isPromptEcho, promptOverlapRatio, PROMPT_ECHO_MAX_WORDS } from './promptEcho'

const PROMPT = 'This is a meeting recording or lecture. Transcribe the spoken words accurately. If there is silence or no speech, return nothing.'

describe('the reported echo', () => {
  it('TC-PE-01: rejects the prompt returned verbatim', () => {
    // This reached a real transcript and was shown to the user as something
    // that had been said in the room.
    expect(isPromptEcho(PROMPT, PROMPT)).toBe(true)
  })

  it('TC-PE-02: rejects a re-punctuated or partial echo', () => {
    // Whisper paraphrases, so matching an exact string would catch the easy
    // half and let the rest through.
    expect(isPromptEcho('This is a meeting recording or lecture', PROMPT)).toBe(true)
    expect(isPromptEcho('transcribe the spoken words accurately', PROMPT)).toBe(true)
    expect(isPromptEcho('If there is silence or no speech return nothing.', PROMPT)).toBe(true)
  })
})

describe('real speech is never discarded', () => {
  it('TC-PE-03: keeps a transcript that merely mentions the meeting', () => {
    expect(isPromptEcho('Okay, so the meeting is at three and Hanna is bringing the slides.', PROMPT)).toBe(false)
  })

  it('TC-PE-04: keeps a long transcript even when it uses prompt words', () => {
    // An echo is bounded by the prompt's length. Losing a lecture to a false
    // positive is far worse than letting one stray sentence through.
    const lecture = Array.from({ length: PROMPT_ECHO_MAX_WORDS + 20 }, () => 'the').join(' ')
    expect(isPromptEcho(lecture, PROMPT)).toBe(false)
  })

  it('TC-PE-05: keeps a short real utterance', () => {
    expect(isPromptEcho('Exam is Thursday.', PROMPT)).toBe(false)
    expect(isPromptEcho('Boca West at three.', PROMPT)).toBe(false)
  })

  it('TC-PE-06: empty input is not an echo', () => {
    expect(isPromptEcho('', PROMPT)).toBe(false)
    expect(isPromptEcho('   ', PROMPT)).toBe(false)
  })

  it('TC-PE-07: an empty prompt rejects nothing', () => {
    expect(isPromptEcho('This is a meeting recording', '')).toBe(false)
  })
})

describe('the ratio', () => {
  it('TC-PE-08: measures against the transcript, not the prompt', () => {
    // A bare echo approaches 1 however little of the prompt it reproduced,
    // while a real transcript is dominated by its own content.
    expect(promptOverlapRatio('this is a meeting recording', PROMPT)).toBe(1)
    expect(promptOverlapRatio('the exam covers chapters four and five', PROMPT)).toBeLessThan(0.4)
  })

  it('TC-PE-09: ignores punctuation and case', () => {
    expect(promptOverlapRatio('THIS IS A MEETING RECORDING!!!', PROMPT)).toBe(1)
  })
})
