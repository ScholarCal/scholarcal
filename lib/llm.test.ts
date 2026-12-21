import { describe, expect, it } from 'vitest'

import {
  DEFAULT_ASSISTANT_CHAT_MODEL,
  buildChatCompletionModelParams,
  readOpenAIErrorDiagnostic,
} from './llm'

describe('chat completion model policy', () => {
  it.each([
    'gpt-5.6',
    'gpt-5.6-luna',
    'gpt-5.6-terra-2026-07-01',
    'gpt-6',
    'gpt-6-luna',
  ])('preserves the non-reasoning contract for %s', (model) => {
    expect(buildChatCompletionModelParams({ model, temperature: 0.1 })).toEqual({
      model,
      reasoning_effort: 'none',
    })
  })

  it('does not send GPT-5.6-only reasoning parameters to an older configured model', () => {
    expect(buildChatCompletionModelParams({
      model: 'gpt-4o-mini',
      temperature: 0.2,
    })).toEqual({
      model: 'gpt-4o-mini',
      temperature: 0.2,
    })
  })

  it('omits response_format for gpt-5.x even when json: true — model rejects it', () => {
    const params = buildChatCompletionModelParams({ model: 'gpt-5.6-luna', json: true })
    expect(params).not.toHaveProperty('response_format')
    expect(params.reasoning_effort).toBe('none') // default
  })

  it('respects explicit reasoning_effort for gpt-5.x', () => {
    expect(buildChatCompletionModelParams({ model: 'gpt-5.6-luna', reasoning_effort: 'low' }).reasoning_effort).toBe('low')
    expect(buildChatCompletionModelParams({ model: 'gpt-5.6-luna', reasoning_effort: 'medium' }).reasoning_effort).toBe('medium')
    expect(buildChatCompletionModelParams({ model: 'gpt-5.6-luna', reasoning_effort: 'none' }).reasoning_effort).toBe('none')
  })

  it('ignores reasoning_effort for gpt-4.x', () => {
    const params = buildChatCompletionModelParams({ model: 'gpt-4o-mini', reasoning_effort: 'low' })
    expect(params).not.toHaveProperty('reasoning_effort')
  })

  it('adds response_format: json_object for gpt-4.x when json: true', () => {
    const params = buildChatCompletionModelParams({ model: 'gpt-4o-mini', json: true })
    expect(params.response_format).toEqual({ type: 'json_object' })
    expect(params).not.toHaveProperty('reasoning_effort')
  })

  it('omits response_format for gpt-4.x when json is not set', () => {
    const params = buildChatCompletionModelParams({ model: 'gpt-4o-mini' })
    expect(params).not.toHaveProperty('response_format')
  })
})

describe('OpenAI error diagnostics', () => {
  it('retains structured identifiers but never retains the free-form provider message', async () => {
    const response = new Response(JSON.stringify({
      error: {
        message: 'Unsupported parameter. Prompt text must never be logged.',
        type: 'invalid_request_error',
        code: 'unsupported_value',
        param: 'reasoning_effort',
      },
    }), {
      status: 400,
      headers: { 'x-request-id': 'req_test-123' },
    })

    const diagnostic = await readOpenAIErrorDiagnostic(response)

    expect(diagnostic).toEqual({
      status: 400,
      requestId: 'req_test-123',
      type: 'invalid_request_error',
      code: 'unsupported_value',
      param: 'reasoning_effort',
    })
    expect(diagnostic).not.toHaveProperty('message')
  })

  it('degrades to status-only diagnostics for a non-JSON upstream response', async () => {
    const diagnostic = await readOpenAIErrorDiagnostic(new Response('<html>bad gateway</html>', {
      status: 502,
    }))

    expect(diagnostic).toEqual({
      status: 502,
      requestId: undefined,
      type: undefined,
      code: undefined,
      param: undefined,
    })
  })
})

describe('the Ask ScholarCal assistant model (AST-011)', () => {
  it('defaults to gpt-6-luna when OPENAI_ASSISTANT_CHAT_MODEL is not set', () => {
    expect(DEFAULT_ASSISTANT_CHAT_MODEL).toBe(process.env.OPENAI_ASSISTANT_CHAT_MODEL?.trim() || 'gpt-6-luna')
  })

  it('never sends gpt-6 a temperature or json_object, and keeps the stated reasoning effort', () => {
    expect(buildChatCompletionModelParams({ model: 'gpt-6-luna', temperature: 0.1, reasoning_effort: 'low', json: true }))
      .toEqual({ model: 'gpt-6-luna', reasoning_effort: 'low' })
  })
})
