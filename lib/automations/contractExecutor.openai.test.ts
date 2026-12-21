import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { executeAllowedContract } from './contractExecutor'

function emailDraftSupabase() {
  return {
    from: vi.fn(() => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        in: vi.fn(() => chain),
        limit: vi.fn(async () => ({ data: [], error: null })),
      }
      return chain
    }),
  } as any
}

describe('automation OpenAI request policy', () => {
  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uses the shared Luna non-reasoning policy for JSON automation calls', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            subject: 'Hello',
            body: 'Draft body',
            to: ['friend@example.com'],
            provider: 'google',
          }),
        },
      }],
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await executeAllowedContract(
      emailDraftSupabase(),
      'email.draft',
      'user-id',
      { to: ['friend@example.com'], intent: 'Say hello' },
      'idempotency-key',
    )

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('https://api.openai.com/v1/chat/completions')
    const body = JSON.parse(String(init?.body))
    expect(body).toMatchObject({
      model: 'gpt-6-luna',
      reasoning_effort: 'low', // contract resolution needs reliability
    })
    expect(body).not.toHaveProperty('temperature')
    // gpt-5.x rejects response_format: json_object — must NOT be sent
    expect(body).not.toHaveProperty('response_format')
  })

  it('throws a stable error without propagating the provider message', async () => {
    const providerMessage = 'Sensitive provider error detail'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      error: {
        message: providerMessage,
        type: 'invalid_request_error',
        code: 'unsupported_value',
        param: 'reasoning_effort',
      },
    }), { status: 400 })))
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(executeAllowedContract(
      emailDraftSupabase(),
      'email.draft',
      'user-id',
      { intent: 'Say hello' },
      'idempotency-key',
    )).rejects.toThrow('OpenAI request failed (400)')

    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(providerMessage)
    expect(errorSpy).toHaveBeenCalledWith(
      '[automations.openai] Chat completion API returned non-2xx',
      expect.objectContaining({
        status: 400,
        upstreamCode: 'unsupported_value',
        upstreamParam: 'reasoning_effort',
      }),
    )
  })
})
