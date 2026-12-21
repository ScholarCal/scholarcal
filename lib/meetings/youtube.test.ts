import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchYouTubeTranscript } from './youtube'

const fetchMock = vi.fn()
const originalSupadataKey = process.env.SUPADATA_API_KEY

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
  if (originalSupadataKey === undefined) delete process.env.SUPADATA_API_KEY
  else process.env.SUPADATA_API_KEY = originalSupadataKey
})

function supadataOk(segments: string[]) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'x-billable-requests': '1' }),
    json: () => Promise.resolve({ content: segments.map((text, i) => ({ text, offset: i * 1000, duration: 1000, lang: 'en' })), lang: 'en', availableLangs: ['en'] }),
  }
}

describe('fetchYouTubeTranscript (MTG-004)', () => {
  it('TC-MTG-YT-LEX-01: reads captions through Supadata first when SUPADATA_API_KEY is set', async () => {
    process.env.SUPADATA_API_KEY = 'supadata-test-key'
    fetchMock.mockResolvedValueOnce(supadataOk(['Hello', 'world']))

    await expect(fetchYouTubeTranscript('https://www.youtube.com/watch?v=abc123')).resolves.toEqual({
      videoId: 'abc123',
      transcript: 'Hello world',
      language: 'en',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toContain('https://api.supadata.ai/v1/transcript?')
  })

  it('TC-MTG-YT-LEX-02: never calls the dead timedtext endpoint', async () => {
    delete process.env.SUPADATA_API_KEY
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ playabilityStatus: { status: 'UNPLAYABLE' } }),
    })

    const error = await fetchYouTubeTranscript('https://www.youtube.com/watch?v=abc123').catch((e) => e)

    expect(error.code).toBe('YOUTUBE_TRANSCRIPT_BLOCKED')
    const urls = fetchMock.mock.calls.map((call) => String(call[0]))
    expect(urls.some((url) => url.includes('/api/timedtext'))).toBe(false)
    expect(urls[0]).toContain('youtubei/v1/player')
  })
})
