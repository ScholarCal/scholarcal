/**
 * The Anthropic transport for LlmSlotRanker.
 *
 * LlmSlotRanker already takes its transport by injection, so which model reasons
 * about the owner's calendar is a wiring decision rather than a rewrite. This
 * module is the second implementation of that seam: same prompts, same validated
 * permutation contract, a different provider behind it.
 *
 * The choice is deliberate about *where* a second model is safe to introduce.
 * Everything protective already sits above this layer — the rule ranker decides
 * what is legal, CompositeRanker re-checks the returned set and falls back to
 * the rule ordering on any failure, and the model never sees an event title
 * (only `profile.toModelContext()`). So a provider swap here cannot widen what
 * the model knows or loosen what it is allowed to decide. Its worst case is the
 * rule ordering, which was computed before this ran.
 *
 * Written with fetch rather than @anthropic-ai/sdk to match every other model
 * call in the codebase (lib/meetings/openai.ts, lib/memory/rag.ts,
 * lib/assistant/webLookup.ts) and to avoid a dependency for one call site.
 */

import { DEFAULT_RANKER_ANTHROPIC_EFFORT, DEFAULT_RANKER_ANTHROPIC_MODEL } from '@/lib/llm'
import type { LlmRankerTransport } from './llmSlotRanker'

const DIRECT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1'
const ANTHROPIC_VERSION = '2023-06-01'

/**
 * Caps thinking *and* answer together on current models. The ranker's answer is
 * a short JSON object; the headroom is for the thinking that precedes it.
 */
const MAX_TOKENS = 8192

export type AnthropicRankerTransportOptions = {
  apiKey?: string
  baseUrl?: string
  model?: string
  effort?: string
}

type AnthropicContentBlock = { type?: string; text?: string }

type AnthropicMessageResponse = {
  content?: AnthropicContentBlock[]
  stop_reason?: string
  stop_details?: { category?: string | null } | null
}

/** True when the environment can actually reach Anthropic. */
export function hasAnthropicCredentials(apiKey = process.env.ANTHROPIC_API_KEY): boolean {
  return typeof apiKey === 'string' && apiKey.trim().length > 0
}

/**
 * Build a ranker transport backed by the Anthropic Messages API.
 *
 * Throws rather than returning a degraded answer on every failure path, because
 * CompositeRanker treats a throw as "use the rules" — which is the correct
 * outcome — while a malformed string would be parsed as if it were a decision.
 */
export function createAnthropicRankerTransport(
  options: AnthropicRankerTransportOptions = {},
): LlmRankerTransport {
  return async (input) => {
    const apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY
    if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not configured')
    const baseUrl = (options.baseUrl ?? process.env.ANTHROPIC_BASE_URL ?? DIRECT_ANTHROPIC_BASE_URL)
      .replace(/\/+$/, '')

    const response = await fetch(`${baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify({
        model: options.model ?? DEFAULT_RANKER_ANTHROPIC_MODEL,
        max_tokens: MAX_TOKENS,
        // Effort rather than a thinking budget: token budgets are rejected on
        // current models, and thinking is on by default.
        output_config: { effort: options.effort ?? DEFAULT_RANKER_ANTHROPIC_EFFORT },
        system: input.systemPrompt,
        messages: [{ role: 'user', content: input.userPrompt }],
      }),
      signal: input.signal,
    })

    if (!response.ok) throw new Error(`Slot ranking model returned ${response.status}`)
    const body = await response.json() as AnthropicMessageResponse

    // Checked before reading content: a declined request is a successful HTTP
    // 200 whose content is empty or partial, so indexing straight into it would
    // read a truncated answer as a complete one.
    if (body.stop_reason === 'refusal') {
      const category = body.stop_details?.category
      throw new Error(`Slot ranking model declined the request${category ? ` (${category})` : ''}`)
    }

    // Thinking blocks arrive alongside the answer and carry no text under the
    // default display setting, so select the text block rather than the first.
    const text = (body.content ?? []).find((block) => block.type === 'text')?.text
    if (!text) throw new Error('Slot ranking model returned no content')
    return text
  }
}
