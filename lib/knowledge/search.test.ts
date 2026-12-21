import { describe, expect, it, vi } from 'vitest'
import { createEmbeddingProvider, OpenAIEmbeddingProvider } from './embeddings'
import { capPerSource, findRelated, knowledgeLinks, makeSnippet, searchKnowledge } from './search'
import { FakeDb, FakeEmbedder } from './testFakeDb'

const OWNER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const MEETING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const NOTE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const EVENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FAR_EVENT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function chunk(sourceType: string, sourceId: string, index: number, extra: Record<string, unknown> = {}) {
  return {
    id: `${sourceType}-${sourceId}-${index}`,
    user_id: OWNER,
    source_type: sourceType,
    source_id: sourceId,
    chunk_index: index,
    content: `Header\n\nBody of ${sourceType} ${index} mentioning Golden`,
    metadata: { title: `${sourceType} title` },
    occurred_at: '2026-11-03T15:00:00Z',
    ...extra,
  }
}

describe('searchKnowledge (API-012)', () => {
  it('TC-KNW-SEARCH-01: passes the owner, filters and query embedding to the hybrid RPC', async () => {
    const db = new FakeDb()
    db.rpcResults.search_knowledge_chunks = [
      { ...chunk('note', NOTE, 0), similarity: 0.61, keyword_rank: 0.2, score: 0.73 },
    ]
    const embedder = new FakeEmbedder()
    const result = await searchKnowledge({
      db, userId: OWNER, embedder,
      params: { query: 'Golden budget', types: ['note', 'email'], since: '2026-11-01T00:00:00Z', limit: 5 },
    })
    expect(db.rpcCalls.find((call) => call.fn === 'search_knowledge_chunks')).toEqual({
      fn: 'search_knowledge_chunks',
      args: expect.objectContaining({
        match_user_id: OWNER,
        query_text: 'Golden budget',
        query_embedding: '[13,1,0]',
        filter_source_types: ['note', 'email'],
        filter_since: '2026-11-01T00:00:00Z',
        filter_until: null,
        // The per-source cap runs inside the ranking query, before the limit;
        // the pool is wider than the page for person-aware re-ranking (KNW-007).
        match_count: 30,
        max_per_source: 2,
      }),
    })
    expect(result.mode).toBe('hybrid')
    expect(result.results[0]).toMatchObject({
      source_type: 'note', source_id: NOTE, title: 'note title', similarity: 0.61, score: 0.73,
      links: { api: `/api/public/v1/notes/${NOTE}`, app: `/notes/${NOTE}` },
    })
    expect(result.results[0].snippet).toBe('Body of note 0 mentioning Golden')
  })

  it('TC-KNW-SEARCH-02: without an embedding provider it searches keywords only', async () => {
    const db = new FakeDb()
    const result = await searchKnowledge({ db, userId: OWNER, embedder: null, params: { query: 'Golden' } })
    expect(result.mode).toBe('keyword')
    expect(db.rpcCalls[0].args).toMatchObject({ match_user_id: OWNER, query_embedding: null, query_text: 'Golden' })
  })

  it('TC-KNW-SEARCH-03: an embedding failure degrades to keyword search instead of failing', async () => {
    const db = new FakeDb()
    const embedder = { model: 'x', embed: vi.fn().mockRejectedValue(new Error('429')) }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await searchKnowledge({ db, userId: OWNER, embedder, params: { query: 'Golden' } })
    expect(result.mode).toBe('keyword')
    warn.mockRestore()
  })

  it('TC-KNW-SEARCH-06: a source whose indexing keeps failing is reported as pending, not silently dropped', async () => {
    const db = new FakeDb({
      knowledge_index_queue: [{
        user_id: OWNER, source_type: 'note', source_id: NOTE, enqueued_at: '2026-11-01T00:00:00Z', attempts: 7,
        last_error: '503 upstream', claim_token: null, claimed_at: null, next_attempt_at: new Date(Date.now() + 60_000).toISOString(),
      }],
    })
    const result = await searchKnowledge({ db, userId: OWNER, embedder: new FakeEmbedder(), params: { query: 'Golden' } })
    expect(result.index).toEqual({ refreshed: 0, pending: true })
  })

  it('TC-KNW-SEARCH-07: a full batch that empties the queue is not reported as pending', async () => {
    const indexer = {
      canEmbed: true,
      drainQueue: vi.fn(async () => ({ processed: 25, failed: 0, remaining: true, stats: {} })),
      pendingCount: vi.fn(async () => 0),
    } as any
    const result = await searchKnowledge({ db: new FakeDb(), userId: OWNER, embedder: new FakeEmbedder(), params: { query: 'Golden' }, indexer })
    expect(result.index).toEqual({ refreshed: 25, pending: false })
    expect(indexer.pendingCount).toHaveBeenCalledWith(OWNER)
  })

  it('TC-KNW-SEARCH-04: refuses to run without an owner id', async () => {
    await expect(searchKnowledge({ db: new FakeDb(), userId: '', embedder: null, params: { query: 'x' } })).rejects.toThrow(/owner/)
  })

  it('TC-KNW-SEARCH-05: caps chunks per source and builds snippets around the query', () => {
    const rows = [1, 2, 3].map((i) => ({ source_type: 'meeting_transcript', source_id: MEETING, i }))
    expect(capPerSource([...rows, { source_type: 'note', source_id: NOTE, i: 4 }], 2).map((row) => row.i)).toEqual([1, 2, 4])
    const long = `Header\n\n${'filler words here '.repeat(60)}Golden said yes ${'more filler '.repeat(40)}`
    const snippet = makeSnippet(long, 'what did golden say')
    expect(snippet).toContain('Golden said yes')
    expect(snippet.startsWith('…')).toBe(true)
    expect(knowledgeLinks('email', `inbox:${NOTE}`, { email_id: NOTE }).api).toBe(`/api/public/v1/mail/${NOTE}`)
    expect(knowledgeLinks('email', `sent:${NOTE}`).api).toBeNull()
    expect(knowledgeLinks('calendar_event', EVENT).app).toBe(`/dashboard?event=${EVENT}`)
  })
})

describe('findRelated (API-013)', () => {
  function relatedDb() {
    return new FakeDb({
      knowledge_chunks: [
        chunk('meeting_summary', MEETING, 0, { metadata: { title: 'Budget sync', meeting_id: MEETING } }),
        chunk('meeting_transcript', MEETING, 0, { metadata: { title: 'Budget sync', meeting_id: MEETING } }),
        chunk('note', NOTE, 0, { metadata: { title: 'Prep', meeting_id: MEETING }, occurred_at: '2026-10-01T00:00:00Z' }),
        chunk('calendar_event', EVENT, 0, { occurred_at: '2026-11-03T15:05:00Z' }),
        chunk('calendar_event', FAR_EVENT, 0, { occurred_at: '2026-11-09T15:00:00Z' }),
        chunk('note', 'not-owner-note', 0, { user_id: OTHER, metadata: { title: 'x', meeting_id: MEETING } }),
      ],
      user_events: [
        { id: EVENT, user_id: OWNER, shared_calendar_id: null },
        { id: FAR_EVENT, user_id: OWNER, shared_calendar_id: null },
      ],
    })
  }

  it('TC-KNW-REL-01: merges semantic neighbours with same-meeting and same-time links', async () => {
    const db = relatedDb()
    db.rpcResults.match_related_knowledge = [
      { ...chunk('calendar_event', FAR_EVENT, 0), similarity: 0.52 },
      { ...chunk('note', NOTE, 0, { metadata: { title: 'Prep', meeting_id: MEETING } }), similarity: 0.7 },
    ]
    const result = await findRelated({ db, userId: OWNER, embedder: null, sourceType: 'meeting_summary', sourceId: MEETING })
    expect(db.rpcCalls[0].args).toMatchObject({ match_user_id: OWNER, anchor_source_type: 'meeting_summary', anchor_source_id: MEETING })
    expect(result!.anchor).toMatchObject({ source_type: 'meeting_summary', source_id: MEETING, title: 'Budget sync' })
    const byId = Object.fromEntries(result!.related.map((hit) => [`${hit.source_type}:${hit.source_id}`, hit]))
    expect(byId[`note:${NOTE}`].reasons.sort()).toEqual(['same_meeting', 'semantic'])
    expect(byId[`note:${NOTE}`].similarity).toBe(0.7)
    expect(byId[`meeting_transcript:${MEETING}`].reasons).toEqual(expect.arrayContaining(['same_meeting']))
    expect(byId[`calendar_event:${EVENT}`].reasons).toEqual(['same_time'])
    expect(byId[`calendar_event:${FAR_EVENT}`].reasons).toEqual(['semantic'])
    // Never the anchor itself, never another owner's chunk.
    expect(byId[`meeting_summary:${MEETING}`]).toBeUndefined()
    expect(byId['note:not-owner-note']).toBeUndefined()
    expect(result!.related[result!.related.length - 1].source_id).toBe(FAR_EVENT)
  })

  it('TC-KNW-REL-02: an unknown or other-owner source returns null (404)', async () => {
    const db = relatedDb()
    expect(await findRelated({ db, userId: OTHER, embedder: null, sourceType: 'meeting_summary', sourceId: MEETING })).toBeNull()
    expect(db.rpcCalls).toHaveLength(0)
  })

  it('TC-KNW-REL-04: events from a shared calendar the owner left are never related, nor an anchor', async () => {
    const CAL = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c'
    const LEFT_EVENT = '10000000-0000-4000-8000-000000000004'
    const db = relatedDb()
    db.rows('knowledge_chunks').push(chunk('calendar_event', LEFT_EVENT, 0, { occurred_at: '2026-11-03T15:10:00Z', metadata: { title: 'Board secrets', calendar_id: CAL } }))
    db.rows('user_events').push({ id: LEFT_EVENT, user_id: OWNER, shared_calendar_id: CAL })
    db.rows('shared_calendars').push({ id: CAL, owner_id: OTHER })
    db.rpcResults.match_related_knowledge = [{ ...chunk('calendar_event', LEFT_EVENT, 0, { metadata: { title: 'Board secrets', calendar_id: CAL } }), similarity: 0.9 }]
    const result = await findRelated({ db, userId: OWNER, embedder: null, sourceType: 'meeting_summary', sourceId: MEETING })
    expect(result!.related.map((hit) => hit.source_id)).not.toContain(LEFT_EVENT)
    expect(result!.related.map((hit) => hit.source_id)).toContain(EVENT)
    expect(await findRelated({ db, userId: OWNER, embedder: null, sourceType: 'calendar_event', sourceId: LEFT_EVENT })).toBeNull()
    // Still a member: visible again.
    db.rows('shared_calendar_members').push({ calendar_id: CAL, user_id: OWNER, role: 'viewer', accepted_at: '2026-10-01T00:00:00Z' })
    const again = await findRelated({ db, userId: OWNER, embedder: null, sourceType: 'meeting_summary', sourceId: MEETING })
    expect(again!.related.map((hit) => hit.source_id)).toContain(LEFT_EVENT)
  })

  it('TC-KNW-REL-03: a types filter limits every kind of link', async () => {
    const db = relatedDb()
    const result = await findRelated({ db, userId: OWNER, embedder: null, sourceType: 'meeting_summary', sourceId: MEETING, types: ['calendar_event'] })
    expect(result!.related.map((hit) => hit.source_type)).toEqual(['calendar_event'])
  })
})

describe('embedding provider', () => {
  it('TC-KNW-EMB-01: is disabled without OPENAI_API_KEY and uses the configured base url', async () => {
    expect(createEmbeddingProvider({})).toBeNull()
    expect(createEmbeddingProvider({ OPENAI_API_KEY: '  ' })).toBeNull()
    expect(createEmbeddingProvider({ OPENAI_API_KEY: 'k' })?.model).toBe('text-embedding-3-small')
  })

  it('TC-KNW-EMB-02: sends <= 100 inputs per request and returns vectors in input order', async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const { input } = JSON.parse(String(init.body)) as { input: string[] }
      const data = input.map((text, index) => ({ index, embedding: [Number(text)] })).reverse()
      return new Response(JSON.stringify({ data }), { status: 200 })
    })
    const provider = new OpenAIEmbeddingProvider('k', 'https://proxy.example/v1/', fetchImpl as unknown as typeof fetch)
    const inputs = Array.from({ length: 250 }, (_, i) => String(i))
    const vectors = await provider.embed(inputs)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
    expect(fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init.body)).input.length)).toEqual([100, 100, 50])
    expect(fetchImpl.mock.calls[0][0]).toBe('https://proxy.example/v1/embeddings')
    expect(vectors.map((vector) => vector[0])).toEqual(inputs.map(Number))
  })

  it('TC-KNW-EMB-03: surfaces a non-retryable API error', async () => {
    const fetchImpl = vi.fn(async () => new Response('bad key', { status: 401 }))
    const provider = new OpenAIEmbeddingProvider('k', undefined, fetchImpl as unknown as typeof fetch)
    await expect(provider.embed(['x'])).rejects.toThrow(/401/)
  })
})
