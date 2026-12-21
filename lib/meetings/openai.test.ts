import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callOpenAI } from './openai'

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fetchMock.mockReset()
})

describe('callOpenAI', () => {
  it('TC-OAI-01: returns null when OPENAI_API_KEY is not set', async () => {
    vi.stubEnv('OPENAI_API_KEY', '')
    const result = await callOpenAI('system', 'user')
    expect(result).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('TC-OAI-02: calls OpenAI and returns content', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ choices: [{ message: { content: '  hello world  ' } }] }),
    })

    const result = await callOpenAI('sys prompt', 'user content')
    expect(result).toBe('hello world')

    const [url, opts] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/chat/completions')
    expect(opts.headers.Authorization).toBe('Bearer test-key')
    const body = JSON.parse(opts.body)
    expect(body.model).toBe('gpt-6-luna')
    expect(body).not.toHaveProperty('temperature')
    expect(body.reasoning_effort).toBe('none')
    expect(body.messages).toHaveLength(2)
  })

  it('TC-OAI-03: returns null on non-ok response', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      error: {
        message: 'sensitive provider detail',
        type: 'invalid_request_error',
        code: 'unsupported_value',
        param: 'reasoning_effort',
      },
    }), { status: 400 }))

    const result = await callOpenAI('sys', 'user')
    expect(result).toBeNull()
  })

  it('TC-OAI-04: uses OPENAI_BASE_URL when set', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    vi.stubEnv('OPENAI_BASE_URL', 'https://custom.proxy.com/v1/')
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.resolve({ choices: [{ message: { content: 'ok' } }] }),
    })

    await callOpenAI('sys', 'user')
    expect(fetchMock.mock.calls[0][0]).toBe('https://custom.proxy.com/v1/chat/completions')
  })

  it('TC-OAI-05: returns null on malformed JSON response', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: () => Promise.reject(new Error('bad json')),
    })

    const result = await callOpenAI('sys', 'user')
    expect(result).toBeNull()
  })

  it('TC-OAI-06: returns null when the upstream transport fails', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
    fetchMock.mockRejectedValueOnce(new TypeError('network detail must not escape'))

    const result = await callOpenAI('sys', 'user')

    expect(result).toBeNull()
  })
})
