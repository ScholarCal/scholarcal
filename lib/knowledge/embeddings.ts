/**
 * Embedding provider for the knowledge index.
 *
 * Same model, dimensions and env as lib/memory/rag.ts (text-embedding-3-small,
 * 1536 dims, OPENAI_API_KEY / OPENAI_BASE_URL) so both vector stores live in
 * one embedding space. Kept in its own module rather than added to rag.ts:
 * tests mock rag.ts wholesale and a new export there would be missing from
 * every mocked factory.
 */

export const KNOWLEDGE_EMBEDDING_MODEL = 'text-embedding-3-small'
export const KNOWLEDGE_EMBEDDING_DIMENSIONS = 1536
/** OpenAI accepts up to 2,048 inputs per request; we stay well below. */
export const MAX_EMBEDDING_BATCH = 100
const MAX_INPUT_CHARS = 24_000

export interface EmbeddingProvider {
  readonly model: string
  /** One vector per input, in input order. */
  embed(texts: string[]): Promise<number[][]>
}

type FetchLike = typeof fetch

export class OpenAIEmbeddingProvider implements EmbeddingProvider {
  readonly model = KNOWLEDGE_EMBEDDING_MODEL

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = 'https://api.openai.com/v1',
    private readonly fetchImpl: FetchLike = fetch,
    private readonly concurrency = 2,
  ) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return []
    const batches: string[][] = []
    for (let i = 0; i < texts.length; i += MAX_EMBEDDING_BATCH) {
      batches.push(texts.slice(i, i + MAX_EMBEDDING_BATCH))
    }
    const results: number[][][] = new Array(batches.length)
    let next = 0
    const worker = async () => {
      while (next < batches.length) {
        const index = next++
        results[index] = await this.embedBatch(batches[index])
      }
    }
    await Promise.all(Array.from({ length: Math.min(this.concurrency, batches.length) }, worker))
    return results.flat()
  }

  private async embedBatch(batch: string[], attempt = 0): Promise<number[][]> {
    const response = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, '')}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: batch.map((text) => text.slice(0, MAX_INPUT_CHARS)),
      }),
    })
    if (!response.ok) {
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt))
        return this.embedBatch(batch, attempt + 1)
      }
      const detail = (await response.text().catch(() => '')).slice(0, 300)
      throw new Error(`Embedding API error ${response.status}: ${detail}`)
    }
    const json = await response.json() as { data?: Array<{ index: number; embedding: number[] }> }
    const data = [...(json.data ?? [])].sort((a, b) => a.index - b.index)
    if (data.length !== batch.length) {
      throw new Error(`Embedding API returned ${data.length} vectors for ${batch.length} inputs`)
    }
    return data.map((item) => item.embedding)
  }
}

/** `null` when no key is configured: indexing is skipped, search falls back to keywords. */
export function createEmbeddingProvider(
  env: Record<string, string | undefined> = process.env as Record<string, string | undefined>,
): EmbeddingProvider | null {
  const apiKey = env.OPENAI_API_KEY?.trim()
  if (!apiKey) return null
  return new OpenAIEmbeddingProvider(apiKey, env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1')
}

/** pgvector text input format, as PostgREST forwards it. */
export function toPgVector(embedding: number[]): string {
  return `[${embedding.join(',')}]`
}
