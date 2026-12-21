import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetUser } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({
    auth: {
      getUser: mockGetUser,
    },
  }),
}))

import { POST } from './route'

describe('POST /api/voice/transcribe', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    mockGetUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    })
  })

  afterEach(() => {
    delete process.env.OPENAI_API_KEY
    vi.unstubAllGlobals()
  })

  it('requires auth', async () => {
    mockGetUser.mockResolvedValueOnce({
      data: { user: null },
      error: null,
    })

    const form = new FormData()
    form.set('audio', new File(['abc'], 'voice.webm', { type: 'audio/webm' }))

    const res = await POST(new Request('http://localhost/api/voice/transcribe', {
      method: 'POST',
      body: form,
    }))

    expect(res.status).toBe(401)
  })

  it('falls back to the browser transcript when server transcription is unavailable', async () => {
    delete process.env.OPENAI_API_KEY

    const form = new FormData()
    form.set('audio', new File(['abc'], 'voice.webm', { type: 'audio/webm' }))
    form.set('browser_transcript', 'hey scholarcal schedule lunch at three p m')

    const res = await POST(new Request('http://localhost/api/voice/transcribe', {
      method: 'POST',
      body: form,
    }))

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      provider: 'browser_fallback',
      degraded: true,
      normalized: 'Schedule lunch at 3 pm',
    })
  })

  it('transcribes with OpenAI and normalizes the result', async () => {
    process.env.OPENAI_API_KEY = 'sk-test'
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: 'schedule office hours for march twenty first at three thirty p m' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const form = new FormData()
    form.set('audio', new File(['abc'], 'voice.webm', { type: 'audio/webm' }))
    form.set('browser_transcript', 'schedule office hours')

    const res = await POST(new Request('http://localhost/api/voice/transcribe', {
      method: 'POST',
      body: form,
    }))

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      provider: 'openai',
      degraded: false,
      normalized: 'Schedule office hours for march 21 at 3:30 pm',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.openai.com/v1/audio/transcriptions',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('keeps a browser fallback when the server transcription network is unavailable', async () => {
    process.env.OPENAI_API_KEY = 'sk-test'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const form = new FormData()
    form.set('audio', new File(['abc'], 'voice.webm', { type: 'audio/webm' }))
    form.set('browser_transcript', 'schedule my homework tonight')

    const res = await POST(new Request('http://localhost/api/voice/transcribe', {
      method: 'POST',
      body: form,
    }))

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      provider: 'browser_fallback',
      degraded: true,
      transcript: 'Schedule my homework tonight',
    })
    warn.mockRestore()
  })

  it('returns a retryable code instead of an unhandled 500 on STT network failure', async () => {
    process.env.OPENAI_API_KEY = 'sk-test'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const form = new FormData()
    form.set('audio', new File(['abc'], 'voice.webm', { type: 'audio/webm' }))

    const res = await POST(new Request('http://localhost/api/voice/transcribe', {
      method: 'POST',
      body: form,
    }))

    expect(res.status).toBe(502)
    await expect(res.json()).resolves.toMatchObject({ code: 'transcription_network_error' })
    warn.mockRestore()
  })
})
