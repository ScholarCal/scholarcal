/**
 * Central LLM configuration for SchollarCal.
 *
 * The chat model is configurable via the OPENAI_CHAT_MODEL env var so that
 * future model swaps are a one-line env change instead of a multi-file code edit.
 *
 * NOTE: This does NOT cover the STT transcription model, which is configured
 * separately via OPENAI_STT_MODEL in lib/voice/stt.ts.
 */

export const DEFAULT_CHAT_MODEL =
  process.env.OPENAI_CHAT_MODEL?.trim() || 'gpt-6-luna'

/**
 * Model used by the in-app "Ask ScholarCal" assistant (AST-011).
 *
 * Has its own setting so the assistant, the one place the owner talks to the
 * model directly, can be moved or rolled back without touching meeting notes,
 * flashcards, or automations. Both default to the same model.
 */
export const DEFAULT_ASSISTANT_CHAT_MODEL =
  process.env.OPENAI_ASSISTANT_CHAT_MODEL?.trim() || 'gpt-6-luna'

/**
 * Model used for hosted web-search lookups.
 *
 * Separate from DEFAULT_CHAT_MODEL on purpose. That call reasons about the
 * user's intent; this one runs a search tool and summarises what it returns, so
 * a small fast model is appropriate and cheaper. More importantly the hosted
 * `web_search_preview` tool is only available on some models, so tying the two
 * together would let a future chat-model swap silently disable search.
 */
export const DEFAULT_WEB_LOOKUP_MODEL =
  process.env.OPENAI_WEB_LOOKUP_MODEL?.trim() || 'gpt-4.1-mini'

/**
 * Model used when the agent's slot ranker runs on Anthropic instead of OpenAI.
 *
 * Kept here with the other model ids so a swap stays a one-line env change.
 * It is deliberately separate from DEFAULT_CHAT_MODEL: the ranker is the only
 * Anthropic call in the codebase, and tying it to the chat model would mean a
 * chat-model swap silently changed which provider negotiation reasons with.
 * See lib/agent/rankers/anthropicTransport.ts.
 */
export const DEFAULT_RANKER_ANTHROPIC_MODEL =
  process.env.ANTHROPIC_RANKER_MODEL?.trim() || 'claude-opus-5'

/**
 * How hard the Anthropic ranker thinks. Low by default: it reorders a handful
 * of already-legal slots inside a 12-second budget, and CompositeRanker falls
 * back to the rule ordering if that budget is missed — so a slower, deeper
 * answer is worth less here than a timely one.
 */
export const DEFAULT_RANKER_ANTHROPIC_EFFORT =
  process.env.ANTHROPIC_RANKER_EFFORT?.trim() || 'low'

export type ChatCompletionModelParams = {
  model: string
  temperature?: number
  reasoning_effort?: 'none' | 'low' | 'medium'
  response_format?: { type: 'json_object' }
}

type ChatCompletionModelParamOptions = {
  model?: string
  temperature?: number
  /**
   * Reasoning effort for gpt-5.x and gpt-6 models.
   * - 'none'   — fastest, for simple extraction/classification tasks
   * - 'low'    — recommended for scheduling/intent parsing where correctness matters
   * - 'medium' — complex multi-step reasoning (rarely needed in SchollarCal)
   * Defaults to 'none' to preserve the latency contract of the migrated gpt-4o-mini calls.
   * Ignored for gpt-4.x models.
   */
  reasoning_effort?: 'none' | 'low' | 'medium'
  /**
   * When true, request JSON output. For gpt-4.x this sets response_format:
   * json_object. For gpt-5.x (which rejects that field) it is omitted —
   * the system prompt already instructs JSON-only output.
   */
  json?: boolean
}

/**
 * Builds the model-specific parameters for a chat completion request.
 *
 * gpt-5.x and gpt-6: add reasoning_effort (default 'none'); never send response_format.
 * gpt-4.x: omits reasoning_effort; sends response_format: json_object when json: true.
 */
export function buildChatCompletionModelParams(
  options: ChatCompletionModelParamOptions = {},
): ChatCompletionModelParams {
  const model = options.model?.trim() || DEFAULT_CHAT_MODEL
  const params: ChatCompletionModelParams = { model }
  // gpt-5.6 and gpt-6 share one request contract (see below).
  const isGpt56 = /^gpt-(?:5\.6|6)(?:[.-]|$)/i.test(model)

  if (options.temperature !== undefined && !isGpt56) {
    params.temperature = options.temperature
  }

  if (isGpt56) {
    // gpt-5.6 rejects temperature in Chat Completions; keep the reliability
    // contract via reasoning_effort instead.
    params.reasoning_effort = options.reasoning_effort ?? 'none'
  }

  // json_object is only supported on gpt-4.x series.
  // gpt-5.6 rejects it with a 400 — rely on prompt instruction instead.
  if (options.json && !isGpt56) {
    params.response_format = { type: 'json_object' }
  }

  return params
}

export type OpenAIErrorDiagnostic = {
  status: number
  requestId?: string
  type?: string
  code?: string
  param?: string
}

function diagnosticToken(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const sanitized = value.trim().replace(/[^a-zA-Z0-9_.:/-]/g, '_').slice(0, 160)
  return sanitized || undefined
}

/**
 * Consume an OpenAI-compatible error response without retaining or logging its
 * free-form message. Codes, parameter names, status, and request IDs are enough
 * to diagnose configuration failures and cannot echo user prompt content.
 */
export async function readOpenAIErrorDiagnostic(
  response: Response,
): Promise<OpenAIErrorDiagnostic> {
  let requestId: string | undefined
  try {
    requestId = diagnosticToken(
      response.headers?.get('x-request-id')
        ?? response.headers?.get('request-id'),
    )
  } catch {
    // Some OpenAI-compatible test doubles do not implement Headers.
  }

  let body: unknown
  try {
    const raw = typeof response.text === 'function' ? await response.text() : ''
    body = raw ? JSON.parse(raw) : undefined
  } catch {
    body = undefined
  }

  const error = body && typeof body === 'object' && 'error' in body
    ? (body as { error?: unknown }).error
    : undefined
  const fields = error && typeof error === 'object'
    ? error as Record<string, unknown>
    : {}

  return {
    status: response.status,
    requestId,
    type: diagnosticToken(fields.type),
    code: diagnosticToken(fields.code),
    param: diagnosticToken(fields.param),
  }
}
