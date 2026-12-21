import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extractMemorableInsights, generateEmbedding, storeMemory, queryMemory } from './rag'

// ---------- Mock fetch for OpenAI ----------

const mockEmbedding = Array(1536).fill(0.01)

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

function setupFetchSuccess() {
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({ data: [{ embedding: mockEmbedding }] }),
  })
}

function setupFetchFailure() {
  mockFetch.mockResolvedValue({
    ok: false,
    status: 500,
    text: async () => 'Internal Server Error',
  })
}

// ---------- Mock Supabase ----------

function createMockSupabase(options: {
  insertResult?: { id: string } | null
  insertError?: { message: string } | null
  rpcResult?: Array<Record<string, unknown>> | null
  rpcError?: { message: string } | null
  selectResult?: Array<Record<string, unknown>> | null
} = {}) {
  const chainable: Record<string, unknown> = {}
  chainable.select = vi.fn(() => chainable)
  chainable.eq = vi.fn(() => chainable)
  chainable.in = vi.fn(() => chainable)
  chainable.order = vi.fn(() => chainable)
  chainable.limit = vi.fn(async () => ({
    data: options.selectResult ?? [],
    error: null,
  }))
  chainable.single = vi.fn(async () => ({
    data: options.insertResult ?? { id: 'mem-1' },
    error: options.insertError ?? null,
  }))
  chainable.insert = vi.fn(() => ({
    select: vi.fn(() => ({
      single: vi.fn(async () => ({
        data: options.insertResult ?? { id: 'mem-1' },
        error: options.insertError ?? null,
      })),
    })),
  }))
  chainable.upsert = vi.fn(() => ({
    select: vi.fn(() => ({
      single: vi.fn(async () => ({
        data: options.insertResult ?? { id: 'mem-1' },
        error: options.insertError ?? null,
      })),
    })),
  }))

  return {
    from: vi.fn(() => chainable),
    rpc: vi.fn(async () => ({
      data: options.rpcResult ?? [],
      error: options.rpcError ?? null,
    })),
  } as unknown as import('@supabase/supabase-js').SupabaseClient
}

// ---------- Tests ----------

describe('rag', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('OPENAI_API_KEY', 'test-key')
  })

  describe('generateEmbedding', () => {
    it('TC-RAG-01: returns 1536-dim vector on success', async () => {
      setupFetchSuccess()
      const emb = await generateEmbedding('test text')
      expect(emb).toHaveLength(1536)
      expect(mockFetch).toHaveBeenCalledOnce()
    })

    it('TC-RAG-02: throws on API failure', async () => {
      setupFetchFailure()
      await expect(generateEmbedding('test')).rejects.toThrow('Embedding API error 500')
    })

    it('TC-RAG-03: throws if no API key', async () => {
      vi.stubEnv('OPENAI_API_KEY', '')
      await expect(generateEmbedding('test')).rejects.toThrow('OPENAI_API_KEY not configured')
    })
  })

  describe('storeMemory', () => {
    it('TC-RAG-04: stores with embedding on success', async () => {
      setupFetchSuccess()
      const supabase = createMockSupabase()
      const result = await storeMemory(supabase, 'u1', 'User likes morning study', 'preference')
      expect(result).toEqual({ id: 'mem-1' })
    })

    it('TC-RAG-05: stores without embedding on fetch failure', async () => {
      setupFetchFailure()
      const supabase = createMockSupabase()
      const result = await storeMemory(supabase, 'u1', 'test', 'study_pattern')
      expect(result).toEqual({ id: 'mem-1' })
    })

    it('TC-RAG-12: upserts against the owner/category/content dedupe boundary', async () => {
      setupFetchSuccess()
      const supabase = createMockSupabase()
      await storeMemory(supabase, 'u1', 'I prefer mornings', 'preference')
      expect((supabase.from('user_memory') as any).upsert).toHaveBeenCalledWith(
        expect.objectContaining({ user_id: 'u1', content: 'I prefer mornings', category: 'preference' }),
        { onConflict: 'user_id,category,content_hash', ignoreDuplicates: false },
      )
    })
  })

  describe('queryMemory', () => {
    it('TC-RAG-06: returns results from RPC', async () => {
      setupFetchSuccess()
      const supabase = createMockSupabase({
        rpcResult: [
          { id: 'm1', content: 'likes math', category: 'preference', metadata: {}, source: 'assistant', created_at: '2026-01-01', similarity: 0.9 },
        ],
      })
      const results = await queryMemory(supabase, 'u1', 'math preference')
      expect(results).toHaveLength(1)
      expect(results[0].content).toBe('likes math')
      expect(results[0].similarity).toBe(0.9)
    })

    it('TC-RAG-07: falls back to recent memories on RPC failure', async () => {
      setupFetchSuccess()
      const supabase = createMockSupabase({
        rpcError: { message: 'function not found' },
        selectResult: [
          { id: 'm2', content: 'fallback', category: 'study_pattern', metadata: {}, source: 'assistant', created_at: '2026-01-01' },
        ],
      })
      const results = await queryMemory(supabase, 'u1', 'anything')
      expect(results).toHaveLength(1)
      expect(results[0].content).toBe('fallback')
    })
  })

  describe('extractMemorableInsights', () => {
    it('TC-RAG-08: extracts preferences', () => {
      const msgs = [
        { role: 'user', content: 'I prefer studying in the morning' },
        { role: 'assistant', content: 'Got it!' },
      ]
      const insights = extractMemorableInsights(msgs)
      expect(insights.length).toBeGreaterThanOrEqual(1)
      expect(insights.some((i) => i.category === 'preference')).toBe(true)
    })

    it('TC-RAG-09: extracts study patterns', () => {
      const msgs = [
        { role: 'user', content: 'I have an exam next Friday for my CS class' },
      ]
      const insights = extractMemorableInsights(msgs)
      expect(insights.some((i) => i.category === 'study_pattern')).toBe(true)
    })

    it('TC-RAG-10: deduplicates same content', () => {
      const msgs = [
        { role: 'user', content: 'I always study math on Mondays' },
      ]
      const insights = extractMemorableInsights(msgs)
      // Even though it matches multiple patterns, content should appear only once
      const contents = insights.map((i) => i.content)
      const unique = new Set(contents)
      expect(contents.length).toBe(unique.size)
    })

    it('TC-RAG-11: ignores assistant messages', () => {
      const msgs = [
        { role: 'assistant', content: 'I prefer to help you study' },
      ]
      const insights = extractMemorableInsights(msgs)
      expect(insights).toHaveLength(0)
    })
  })
})
