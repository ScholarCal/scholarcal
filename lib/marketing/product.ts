import { PLAN_CATALOG } from '@/lib/billing/planCatalog'
import { rankKnowledgeHits, capPerSource } from '@/lib/knowledge/search'
import { analyzeQuery } from '@/lib/knowledge/queryAnalysis'
import { validateCitations } from '@/lib/knowledge/answer'
import { OpenAIEmbeddingProvider, toPgVector, type EmbeddingProvider } from '@/lib/knowledge/embeddings'
import { safeOutput } from './policy'
import { z } from 'zod'

export const publicPages = [
  '/',
  '/product',
  '/integrations',
  '/enterprise',
  '/security',
  '/docs',
  '/docs/api',
  '/docs/sdk',
  '/docs/agent-skills',
  '/agents',
  '/changelog',
  '/help',
  '/pricing',
  '/skill.md',
  '/openapi.yaml',
] as const
export const plans = () =>
  Object.values(PLAN_CATALOG)
    .map(
      (p) =>
        p.name +
        ' $' +
        p.monthlyPrice +
        '/month or $' +
        p.annualPrice +
        '/year. Weekly limits (null means unlimited) ' +
        JSON.stringify(p.weekly),
    )
    .join('\n')
const row = z.object({
  source_type: z.literal('product'),
  source_id: z.enum(publicPages),
  metadata: z.object({ title: z.string() }),
  content: z.string(),
  score: z.number(),
})
export type Source = { path: string; text: string }
type RPC = (
  name: string,
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error?: unknown }>
// A slow embedding request must not strand the turn. Keep the shared model
// and fall back to the keyword index inside the same RPC.
function boundedEmbeddings() {
  const key = process.env.OPENAI_API_KEY?.trim()
  if (!key) return null
  return new OpenAIEmbeddingProvider(
    key,
    process.env.OPENAI_BASE_URL?.trim() || undefined,
    (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(2500) }),
  )
}
// The index needs every plain word to match, which a whole question rarely does.
const anyWord = (query: string) =>
  (query.match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => !/^or$/i.test(word)).join(' or ')
const embeddings = new Map<string, number[]>()
export class ProductSearch {
  constructor(
    private rpc: RPC,
    private provider: EmbeddingProvider | null = boundedEmbeddings(),
  ) {}
  async find(query: string, version: string): Promise<Source[]> {
    const started = Date.now(),
      key = version + '|' + query
    let vector = embeddings.get(key)
    if (!vector && this.provider) {
      try {
        ;[vector] = await this.provider.embed([query])
        if (embeddings.size >= 100) embeddings.clear()
        embeddings.set(key, vector)
      } catch {
        /* Keyword ranking still works. */
      }
    }
    const { data, error } = await this.rpc('search_scholarcal_product', {
      p_query: vector ? query : anyWord(query),
      p_embedding: vector ? toPgVector(vector) : null,
    })
    if (error || !Array.isArray(data)) throw new Error('Search unavailable')
    const rows = data.flatMap((raw) => {
      const hit = row.safeParse(raw)
      return hit.success ? [{ ...hit.data, similarity: null }] : []
    })
    const sources = capPerSource(rankKnowledgeHits(rows, analyzeQuery(query)), 2)
      .slice(0, 6)
      .map((r) => ({
        path: String(r.source_id),
        text: r.source_id === '/pricing' ? plans() : r.content,
      }))
    if (/pric|cost|plan|free|limit|allowance|upgrade/i.test(query)) {
      sources.unshift({ path: '/pricing', text: plans() })
    }
    console.info('product.search', { ms: Date.now() - started, count: sources.length })
    return sources.slice(0, 6)
  }
}
export function cited(text: string, sources: Source[]) {
  const { reply, cited } = validateCitations(
    text,
    sources.map((_, i) => 'M' + (i + 1)),
  )
  const refs = cited.map((k) => sources[Number(k.slice(1)) - 1])
  if (!refs.length || !safeOutput(reply) || !reply.replace(/\[M[\dM, ]+\]/g, '').trim()) return null
  const prices = reply.match(/(?:[$€£]\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?\s*(?:USD|dollars))/gi) ?? []
  if (prices.some((p) => !refs.some((s) => s.path === '/pricing' && plans().includes(p + '/'))))
    return null
  return { text: reply.replace(/\s*\[M[\dM, ]+\]/g, ''), links: [...new Set(refs.map((r) => r.path))] }
}
