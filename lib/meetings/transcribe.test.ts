import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  TRANSCRIPTION_ATTEMPT_TIMEOUT_MS,
  transcribeAudio,
  isHallucinatedTranscript,
} from './transcribe'

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fetchMock.mockReset()
})

describe('transcribeAudio', () => {
  it('TC-WHISPER-01: throws MeetingError when OPENAI_API_KEY is not set', async () => {
    vi.stubEnv('OPENAI_API_KEY', '')
    await expect(transcribeAudio(Buffer.alloc(2000), 'test.webm'))
      .rejects.toThrow('OPENAI_API_KEY is not set')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('TC-WHISPER-02: sends FormData to Whisper API and returns transcript', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ text: '  Hello from audio  ' }),
    })

    const result = await transcribeAudio(Buffer.alloc(2000), 'recording.mp3')
    expect(result).toBe('Hello from audio')

    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions')
    expect(opts.headers.Authorization).toBe('Bearer test-key')
    expect(opts.body).toBeInstanceOf(FormData)
    expect(opts.body.get('model')).toBe('gpt-4o-mini-transcribe')
    expect(opts.signal).toBeInstanceOf(AbortSignal)
    expect(TRANSCRIPTION_ATTEMPT_TIMEOUT_MS).toBe(120_000)
  })

  it('uses the configured transcription model when provided', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    vi.stubEnv('OPENAI_STT_MODEL', 'gpt-4o-transcribe')
    fetchMock.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ text: 'Hello' }) })

    await transcribeAudio(Buffer.alloc(2000), 'recording.webm')

    expect(fetchMock.mock.calls[0][1].body.get('model')).toBe('gpt-4o-transcribe')
  })

  it('TC-WHISPER-03: throws MeetingError on API failure', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400, statusText: 'Bad Request', text: () => Promise.resolve('') })

    await expect(transcribeAudio(Buffer.alloc(2000), 'test.ogg'))
      .rejects.toThrow('Whisper API returned 400')
  })

  it('TC-WHISPER-04: throws MeetingError on empty transcript', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ text: '   ' }),
    })

    await expect(transcribeAudio(Buffer.alloc(2000), 'test.webm'))
      .rejects.toThrow('Whisper returned empty transcript')
  })

  it('TC-WHISPER-05: throws MeetingError when audio buffer is too small', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    await expect(transcribeAudio(Buffer.from('tiny'), 'test.webm'))
      .rejects.toThrow('Audio chunk too small')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// isHallucinatedTranscript — hallucination detection tests
// ---------------------------------------------------------------------------

describe('isHallucinatedTranscript', () => {
  // --- True positives: should be detected as hallucination ---

  it('HAL-01: pure ordinal counting', () => {
    expect(isHallucinatedTranscript('1st. 2nd. 3rd. 4th. 5th.')).toBe(true)
  })

  it('HAL-02: ordinals with "Silence." prefix (the original bug)', () => {
    expect(isHallucinatedTranscript('Silence. 1st. 2nd. 3rd. 4th. 5th. 6th. 7th. 8th.')).toBe(true)
  })

  it('HAL-03: repeated Q&A', () => {
    expect(isHallucinatedTranscript('Q&A Q&A Q&A Q&A Q&A Q&A Q&A Q&A Q&A Q&A')).toBe(true)
  })

  it('HAL-04: repeated Silence', () => {
    expect(isHallucinatedTranscript('Silence. Silence. Silence.')).toBe(true)
  })

  it('HAL-05: slide measurements', () => {
    expect(isHallucinatedTranscript(
      'Slide 1.5mm Slide 2.5mm Slide 3.5mm Slide 4.5mm Slide 5.5mm Slide 6.5mm',
    )).toBe(true)
  })

  it('HAL-06: CJK characters (Chinese hallucination)', () => {
    const chinese = '現在,我們將使用所有機械的融合處. 現在,我們將使用所有機械的融合處. 現在,我們將使用所有機械的融合處.'
    expect(isHallucinatedTranscript(chinese)).toBe(true)
  })

  it('HAL-07: recipe ingredients', () => {
    expect(isHallucinatedTranscript(
      '10 g Vanilla extract 10 g Cocoa powder 15 g Almond powder 15 g Cocoa powder 2 g Baking powder 2 g Baking soda Mix well',
    )).toBe(true)
  })

  it('HAL-08: repeated sentence', () => {
    expect(isHallucinatedTranscript(
      'The quick brown fox. The quick brown fox. The quick brown fox. The quick brown fox. The quick brown fox.',
    )).toBe(true)
  })

  it('HAL-09: "thanks for watching" filler', () => {
    expect(isHallucinatedTranscript('Thanks for watching')).toBe(true)
  })

  it('HAL-10: single word "you"', () => {
    expect(isHallucinatedTranscript('you')).toBe(true)
  })

  it('HAL-11: single word repeated many times', () => {
    expect(isHallucinatedTranscript(
      'hello hello hello hello hello hello hello hello hello hello hello hello',
    )).toBe(true)
  })

  it('HAL-12: empty string', () => {
    expect(isHallucinatedTranscript('')).toBe(true)
  })

  it('HAL-13: mixed ordinals + CJK (multiple weak signals)', () => {
    expect(isHallucinatedTranscript(
      'Silence. 1st. 2nd. 3rd. 謝謝觀看. 謝謝觀看. Q&A.',
    )).toBe(true)
  })

  // --- True negatives: should NOT be detected as hallucination ---

  it('NEG-01: ordinals in natural speech', () => {
    expect(isHallucinatedTranscript(
      "Let's discuss the 1st and 2nd quarter results.",
    )).toBe(false)
  })

  it('NEG-02: single ordinal in real sentence', () => {
    expect(isHallucinatedTranscript(
      'The project is due on the 3rd. Please submit by Friday.',
    )).toBe(false)
  })

  it('NEG-03: measurement word in normal context', () => {
    expect(isHallucinatedTranscript(
      'We need 2 cups of coffee for the meeting.',
    )).toBe(false)
  })

  it('NEG-04: single Q&A reference', () => {
    expect(isHallucinatedTranscript(
      'The Q&A session will start after the presentation.',
    )).toBe(false)
  })

  it('NEG-05: normal meeting dialogue', () => {
    expect(isHallucinatedTranscript(
      'I think we should increase the budget by 15% for next quarter and revisit the timeline.',
    )).toBe(false)
  })

  it('NEG-06: structured speech with ordinals', () => {
    expect(isHallucinatedTranscript(
      'So the 1st point is about hiring, the 2nd is about budget. Let me also mention that we agreed on the 3rd item last week.',
    )).toBe(false)
  })
})
