import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAnthropicRankerTransport, hasAnthropicCredentials } from './anthropicTransport'

/**
 * The transport is the only place a provider swap can go wrong silently: every
 * layer above it treats a throw as "use the rule ordering", so a malformed
 * success is far worse than a failure. These cover the paths where Anthropic's
 * response shape differs from the OpenAI one the ranker was built against.
 */

const INPUT = {
  systemPrompt: 'order the slots',
  userPrompt: 'candidates here',
  signal: new AbortController().signal,
}

function respond(body: unknown, init: { ok?: boolean; status?: number } = {}) {
  return vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => body,
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('createAnthropicRankerTransport', () => {
  it('returns the text block, not the first block', async () => {
    // Thinking is on by default on current models, so a thinking block
    // precedes the answer — and carries no text under the default display.
    const fetchMock = respond({
      stop_reason: 'end_turn',
      content: [
        { type: 'thinking', thinking: '' },
        { type: 'text', text: '{"order":[1,0]}' },
      ],
    })
    vi.stubGlobal('fetch', fetchMock)

    const transport = createAnthropicRankerTransport({ apiKey: 'sk-test' })
    expect(await transport(INPUT)).toBe('{"order":[1,0]}')
  })

  it('sends the prompts in Anthropic message shape with auth headers', async () => {
    // Assert the built-in default endpoint, independent of any ambient
    // ANTHROPIC_BASE_URL the runner may export (a dev/proxy value without the
    // /v1 segment would otherwise make this read the environment, not the code).
    vi.stubEnv('ANTHROPIC_BASE_URL', undefined)
    const fetchMock = respond({ content: [{ type: 'text', text: '{}' }] })
    vi.stubGlobal('fetch', fetchMock)

    await createAnthropicRankerTransport({ apiKey: 'sk-test', model: 'claude-test' })(INPUT)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(init.headers['x-api-key']).toBe('sk-test')
    expect(init.headers['anthropic-version']).toBe('2023-06-01')

    const body = JSON.parse(init.body)
    expect(body.model).toBe('claude-test')
    // The system prompt is a top-level field here, not a message role.
    expect(body.system).toBe('order the slots')
    expect(body.messages).toEqual([{ role: 'user', content: 'candidates here' }])
    // Token budgets are rejected on current models; effort is the control.
    expect(body).not.toHaveProperty('thinking')
    expect(body).not.toHaveProperty('temperature')
    expect(body.output_config.effort).toBeTruthy()
  })

  it('throws on a refusal rather than reading empty content as an answer', async () => {
    // A decline is a successful HTTP 200 — the failure is in the body.
    vi.stubGlobal('fetch', respond({
      stop_reason: 'refusal',
      stop_details: { category: 'cyber' },
      content: [],
    }))

    await expect(createAnthropicRankerTransport({ apiKey: 'sk-test' })(INPUT))
      .rejects.toThrow(/declined/i)
  })

  it('throws when no text block came back', async () => {
    vi.stubGlobal('fetch', respond({ stop_reason: 'end_turn', content: [{ type: 'thinking' }] }))

    await expect(createAnthropicRankerTransport({ apiKey: 'sk-test' })(INPUT))
      .rejects.toThrow(/no content/i)
  })

  it('throws on a non-2xx response', async () => {
    vi.stubGlobal('fetch', respond({}, { ok: false, status: 429 }))

    await expect(createAnthropicRankerTransport({ apiKey: 'sk-test' })(INPUT))
      .rejects.toThrow(/429/)
  })

  it('throws when no key is configured instead of calling out', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    const fetchMock = respond({})
    vi.stubGlobal('fetch', fetchMock)

    await expect(createAnthropicRankerTransport()(INPUT)).rejects.toThrow(/ANTHROPIC_API_KEY/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('honours a base URL override without doubling the slash', async () => {
    const fetchMock = respond({ content: [{ type: 'text', text: '{}' }] })
    vi.stubGlobal('fetch', fetchMock)

    await createAnthropicRankerTransport({ apiKey: 'sk-test', baseUrl: 'https://proxy.test/v1/' })(INPUT)

    expect(fetchMock.mock.calls[0][0]).toBe('https://proxy.test/v1/messages')
  })
})

describe('hasAnthropicCredentials', () => {
  it('rejects missing and whitespace-only keys', () => {
    expect(hasAnthropicCredentials(undefined)).toBe(false)
    expect(hasAnthropicCredentials('   ')).toBe(false)
    expect(hasAnthropicCredentials('sk-test')).toBe(true)
  })
})
