import { beforeEach, describe, expect, it, vi } from 'vitest'

const search = vi.fn()
vi.mock('@/lib/knowledge/search', () => ({ searchKnowledge: (...args: unknown[]) => search(...args) }))
vi.mock('@/lib/meetings/openai', () => ({ callOpenAI: vi.fn() }))

import { PREP_MODEL_TIMEOUT_MS, PREP_REQUEST_BUDGET_MS, PrepTimeoutError, clearPrepMemory, prepareCards, relevantHits } from './prepService'

const event = { id: 'evt-1', title: 'COP3410C Midterm 2', start_time: '2026-11-19T20:00:00Z' }
const hit = (id: string, extra: object = {}) => ({
  source_type: 'note', source_id: id, chunk_index: 0, title: 'COP3410C Midterm 2 review', snippet: 'A heap is a complete binary tree; heapify runs in linear time.',
  occurred_at: null, similarity: 0.6, keyword_rank: 0.2, score: 1, metadata: {}, links: { api: null, app: '/notes/' + id }, ...extra,
})
const cardsJson = JSON.stringify({ cards: [{ front: 'Heapify cost', back: 'Heapify runs in linear time.', source: 'N1' }] })

function deps(answer: string | null = cardsJson, allowed = true) {
  return {
    db: {}, embedder: null,
    complete: vi.fn(async () => answer),
    reserve: vi.fn(async () => allowed),
    refund: vi.fn(async () => {}),
    now: () => new Date('2026-11-19T18:00:00Z'),
  }
}

describe('prep service (CMP-010)', () => {
  beforeEach(() => { search.mockReset(); clearPrepMemory() })

  it('TC-CMP-PREP-05: with no matching notes it answers no_notes without a model call or quota', async () => {
    search.mockResolvedValue({ results: [hit('weak', { keyword_rank: 0, similarity: 0.2 }), hit('evt-1', { source_type: 'calendar_event' }),
      // The same class on another day is not a note about it.
      hit('evt-0', { source_type: 'calendar_event', title: 'COP3410C Midterm 2 [COP3410C 001 20209]' }),
      hit('evt-9', { source_type: 'calendar_event', title: 'COP3410C Midterm 2 (Tentative)' })] })
    const d = deps()
    expect(await prepareCards('u1', event, 'exam', null, d)).toEqual({ status: 'no_notes', hash: null })
    expect(d.complete).not.toHaveBeenCalled()
    expect(d.reserve).not.toHaveBeenCalled()
    expect(search.mock.calls.map((call) => call[0].params.types)).toEqual([['note', 'meeting_summary'], ['calendar_event']])
    expect(search.mock.calls[0][0].params.query).toBe('COP3410C Midterm 2')
  })

  it('TC-CMP-PREP-06: one reserved model call makes cited cards; the same notes later cost nothing', async () => {
    search.mockResolvedValue({ results: [hit('n1')] })
    const d = deps()
    const first = await prepareCards('u1', event, 'exam', null, d)
    expect(first).toMatchObject({ status: 'cards', cards: [{ front: 'Heapify cost', source: { id: 'n1', href: '/notes/n1' } }] })
    expect(d.reserve).toHaveBeenCalledOnce()
    expect(d.complete).toHaveBeenCalledOnce()
    const hash = (first as { hash: string }).hash
    expect(await prepareCards('u1', event, 'exam', hash, d)).toEqual({ status: 'unchanged', hash })
    clearPrepMemory()
    // A changed note gives a new hash and a new call.
    search.mockResolvedValue({ results: [hit('n1', { snippet: 'Heapify runs in linear time; heaps support decrease-key.' })] })
    const changed = await prepareCards('u1', event, 'exam', hash, d)
    expect((changed as { hash: string }).hash).not.toBe(hash)
    expect(d.complete).toHaveBeenCalledTimes(2)
  })

  it('TC-CMP-PREP-07: refunds when the model returns nothing usable, and stops at the weekly limit', async () => {
    search.mockResolvedValue({ results: [hit('n1')] })
    const empty = deps(JSON.stringify({ cards: [{ front: 'Made up', back: 'Quantum sorting beats everything.', source: 'N1' }] }))
    expect(await prepareCards('u1', event, 'exam', null, empty)).toMatchObject({ status: 'no_notes' })
    expect(empty.refund).toHaveBeenCalledWith('companion_prep_empty')
    clearPrepMemory()
    const limited = deps(cardsJson, false)
    expect(await prepareCards('u1', event, 'exam', null, limited)).toEqual({ status: 'quota' })
    expect(limited.complete).not.toHaveBeenCalled()
  })

  it('TC-CMP-PREP-09: a failed model call refunds, caches nothing and is retried; the call has a deadline inside the route limit', async () => {
    search.mockResolvedValue({ results: [hit('n1')] })
    const failed = deps(null)
    await expect(prepareCards('u1', event, 'exam', null, failed)).rejects.toThrow('Prep model unavailable')
    expect(failed.refund).toHaveBeenCalledWith('companion_prep_failed')
    const options = (failed.complete.mock.calls[0] as unknown[])[2] as { signal?: AbortSignal }
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(PREP_MODEL_TIMEOUT_MS).toBeLessThan(60_000)
    const retry = deps()
    expect(await prepareCards('u1', event, 'exam', null, retry)).toMatchObject({ status: 'cards' })
    expect(retry.complete).toHaveBeenCalledOnce()
  })

  it('TC-CMP-PREP-11: slow retrieval then a slow model stays inside one request budget and refunds before the route limit', async () => {
    expect(PREP_REQUEST_BUDGET_MS).toBeLessThanOrEqual(50_000)
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    // Retrieval eats most of the budget; the model never answers on its own.
    search.mockImplementation(async () => { await sleep(60); return { results: [hit('n1')] } })
    const d = { ...deps(), budgetMs: 200, minModelMs: 10, complete: vi.fn((_s: string, _u: string, opts?: { signal?: AbortSignal }) =>
      new Promise<string | null>((_, reject) => opts?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))) }
    const started = Date.now()
    await expect(prepareCards('u1', event, 'exam', null, d)).rejects.toBeInstanceOf(PrepTimeoutError)
    // Whole request (two searches + model) ended near the budget, not 120 ms + 35 s.
    expect(Date.now() - started).toBeLessThan(400)
    expect(d.reserve).toHaveBeenCalledOnce()
    expect(d.refund).toHaveBeenCalledWith('companion_prep_failed')

    // Retrieval alone past the budget: fails before reserving anything.
    clearPrepMemory()
    search.mockImplementation(async () => { await sleep(150); return { results: [hit('n1')] } })
    const slow = { ...deps(), budgetMs: 100, minModelMs: 10 }
    await expect(prepareCards('u1', event, 'exam', null, slow)).rejects.toBeInstanceOf(PrepTimeoutError)
    expect(slow.reserve).not.toHaveBeenCalled()
    expect(slow.complete).not.toHaveBeenCalled()

    // Too little time left for a model call: no reservation either.
    clearPrepMemory()
    search.mockImplementation(async () => { await sleep(40); return { results: [hit('n1')] } })
    const tight = { ...deps(), budgetMs: 100, minModelMs: 50 }
    await expect(prepareCards('u1', event, 'exam', null, tight)).rejects.toBeInstanceOf(PrepTimeoutError)
    expect(tight.reserve).not.toHaveBeenCalled()
  })

  it('keeps hits that match by keyword or are semantically close, notes before calendar items', () => {
    const midterm = { id: 'e', title: 'Heapify Midterm' }
    expect(relevantHits([hit('cal', { source_type: 'calendar_event', title: 'Assignment 5', snippet: 'Heapify midterm practice problems' }), hit('a', { snippet: 'Heapify midterm topics' }), hit('b', { keyword_rank: 0, similarity: 0.5 }), hit('c', { keyword_rank: null, similarity: 0.3 })] as any, midterm)
      .map((h) => h.source_id)).toEqual(['a', 'b', 'cal'])
    // One shared common word is not enough (Methods of Calculus vs. a Python lecture on methods).
    expect(relevantHits([hit('oop', { title: 'Introduction to object-oriented programming', snippet: 'Python methods and classes', similarity: 0.2 })] as any,
      { id: 'calc', title: 'Methods of Calculus' })).toEqual([])
  })
})
