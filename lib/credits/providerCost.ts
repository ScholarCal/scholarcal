/**
 * Provider cost estimates for the credits shadow meter (CRD-003).
 *
 * Measured quantities (audio seconds, model tokens from API responses) are
 * turned into USD with a small price table so the owner can compare simulated
 * credits with what each call really cost. Unknown models return null rather
 * than a guess; `CREDITS_MODEL_PRICES_JSON` adds or overrides entries without a
 * deploy, e.g. {"gpt-6-luna":{"inputPerMTok":0.1,"cachedInputPerMTok":0.01,"outputPerMTok":0.5}}.
 */

export type ModelPrice = {
  /** USD per 1M input tokens. */
  inputPerMTok: number
  /** USD per 1M cached input tokens; defaults to inputPerMTok. */
  cachedInputPerMTok?: number
  /** USD per 1M output tokens. */
  outputPerMTok: number
}

export type AudioPrice = { perMinuteUsd: number }

/** Published list prices checked 2026-11-19; update with the provider pages. */
export const DEFAULT_MODEL_PRICES: Record<string, ModelPrice> = {
  'gpt-4o-mini': { inputPerMTok: 0.15, cachedInputPerMTok: 0.075, outputPerMTok: 0.6 },
  'gpt-4.1-mini': { inputPerMTok: 0.4, cachedInputPerMTok: 0.1, outputPerMTok: 1.6 },
  'gpt-5-mini': { inputPerMTok: 0.25, cachedInputPerMTok: 0.025, outputPerMTok: 2 },
  'gpt-5': { inputPerMTok: 1.25, cachedInputPerMTok: 0.125, outputPerMTok: 10 },
}

export const DEFAULT_AUDIO_PRICES: Record<string, AudioPrice> = {
  'gpt-4o-mini-transcribe': { perMinuteUsd: 0.003 },
  'gpt-4o-transcribe': { perMinuteUsd: 0.006 },
  'whisper-1': { perMinuteUsd: 0.006 },
  // ElevenLabs Scribe v2 Realtime, upper end of $0.22–0.39/hour.
  'scribe_v2_realtime': { perMinuteUsd: 0.0065 },
}

export type ProviderUsage = {
  provider?: 'openai' | 'elevenlabs' | 'supadata' | string
  model?: string | null
  inputTokens?: number
  cachedInputTokens?: number
  outputTokens?: number
  audioSeconds?: number
}

function modelPrices(env: Record<string, string | undefined>): Record<string, ModelPrice> {
  const raw = env.CREDITS_MODEL_PRICES_JSON
  if (!raw) return DEFAULT_MODEL_PRICES
  try {
    const parsed = JSON.parse(raw) as Record<string, ModelPrice>
    return { ...DEFAULT_MODEL_PRICES, ...parsed }
  } catch {
    return DEFAULT_MODEL_PRICES
  }
}

/** Reads `usage` from a Chat Completions response body; null when absent. */
export function usageFromChatCompletion(body: unknown, model?: string | null): ProviderUsage | null {
  const usage = (body as { usage?: Record<string, unknown> } | null)?.usage
  if (!usage || typeof usage !== 'object') return null
  const input = Number(usage.prompt_tokens)
  const output = Number(usage.completion_tokens)
  const cached = Number((usage.prompt_tokens_details as Record<string, unknown> | undefined)?.cached_tokens ?? 0)
  if (!Number.isFinite(input) || !Number.isFinite(output)) return null
  const responseModel = (body as { model?: unknown }).model
  return {
    provider: 'openai',
    model: typeof responseModel === 'string' ? responseModel : model ?? null,
    inputTokens: input,
    cachedInputTokens: Number.isFinite(cached) ? cached : 0,
    outputTokens: output,
  }
}

function lookupModel(prices: Record<string, ModelPrice>, model: string): ModelPrice | null {
  if (prices[model]) return prices[model]
  // Dated snapshots ("gpt-4o-mini-2024-07-18") price like their family.
  const family = Object.keys(prices)
    .filter((name) => model.startsWith(`${name}-`))
    .sort((a, b) => b.length - a.length)[0]
  return family ? prices[family] : null
}

export function estimateProviderCostUsd(
  usage: ProviderUsage | null | undefined,
  env: Record<string, string | undefined> = process.env,
): number | null {
  if (!usage) return null
  let total = 0
  let priced = false
  if (usage.audioSeconds !== undefined && usage.model) {
    const audio = DEFAULT_AUDIO_PRICES[usage.model]
    if (audio) {
      total += (Math.max(0, usage.audioSeconds) / 60) * audio.perMinuteUsd
      priced = true
    }
  }
  if (usage.inputTokens !== undefined && usage.model) {
    const price = lookupModel(modelPrices(env), usage.model)
    if (price) {
      const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens)
      const uncached = usage.inputTokens - cached
      total += (uncached * price.inputPerMTok
        + cached * (price.cachedInputPerMTok ?? price.inputPerMTok)
        + (usage.outputTokens ?? 0) * price.outputPerMTok) / 1_000_000
      priced = true
    }
  }
  return priced ? Math.round(total * 1_000_000) / 1_000_000 : null
}
