import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { performWebLookup } from './webLookup'

const originalApiKey = process.env.OPENAI_API_KEY

describe('performWebLookup', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'test-key'
  })
  afterEach(() => {
    if (originalApiKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = originalApiKey
    vi.unstubAllGlobals()
  })

  it('calls the Responses API with the web_search_preview tool and extracts output_text', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      expect(String(url)).toBe('https://api.openai.com/v1/responses')
      const body = JSON.parse(String(init?.body))
      expect(body.tools).toEqual([{ type: 'web_search_preview' }])
      expect(body.input).toBe('Boca Tri-Rail weekday schedule after 3pm')
      return new Response(JSON.stringify({ output_text: 'Departures: 3:37 PM, 4:07 PM, 4:37 PM' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const result = await performWebLookup('Boca Tri-Rail weekday schedule after 3pm')

    expect(result).toEqual({ ok: true, content: 'Departures: 3:37 PM, 4:07 PM, 4:37 PM' })
  })

  it('falls back to walking the output array when output_text is absent', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      output: [{ content: [{ type: 'output_text', text: 'Fallback extracted text' }] }],
    }), { status: 200 })))

    const result = await performWebLookup('some query')

    expect(result).toEqual({ ok: true, content: 'Fallback extracted text' })
  })

  it('returns a graceful error when no API key is configured', async () => {
    delete process.env.OPENAI_API_KEY
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const result = await performWebLookup('some query')

    expect(result).toEqual({ ok: false, error: 'Web lookup is not configured.' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns a graceful error on a non-ok upstream response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))

    const result = await performWebLookup('some query')

    expect(result).toEqual({ ok: false, error: 'Web lookup failed (500).' })
  })

  it('returns a graceful error when the request throws', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down') }))

    const result = await performWebLookup('some query')

    expect(result.ok).toBe(false)
  })
})
