import { describe, expect, it } from 'vitest'
import { hashContent } from './chunker'
import { KnowledgeIndexer, planIndexChanges, retryDelayMs } from './indexer'
import { FakeDb, FakeEmbedder } from './testFakeDb'
import type { KnowledgeDocument } from './types'

const OWNER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const EVENT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const EVENT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const NOTE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'

function event(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    user_id: OWNER,
    title: 'Grant check-in with Golden',
    description: 'Discuss the budget',
    location: 'Zoom',
    start_time: '2026-11-03T15:00:00.000Z',
    end_time: '2026-11-03T16:00:00.000Z',
    status: 'confirmed',
    all_day: false,
    kind: 'event',
    shared_calendar_id: null,
    ...overrides,
  }
}

/** What the enqueue triggers do on a source write: re-dirty the entry and void any claim. */
function triggerEnqueue(db: FakeDb, userId: string, sourceType: string, sourceId: string) {
  const queue = db.rows('knowledge_index_queue')
  const fields = {
    enqueued_at: new Date(Date.now() + queue.length).toISOString(),
    attempts: 0,
    last_error: null,
    claim_token: null,
    claimed_at: null,
    next_attempt_at: new Date(0).toISOString(),
  }
  const existing = queue.find((row) => row.user_id === userId && row.source_type === sourceType && row.source_id === sourceId)
  if (existing) Object.assign(existing, fields)
  else queue.push({ user_id: userId, source_type: sourceType, source_id: sourceId, ...fields })
}

function noteRow(id: string, text: string) {
  return { id, user_id: OWNER, title: 'Budget', plain_text: text, meeting_id: null, occurred_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', deleted_at: null, tags: [], course_name: null, archived_at: null }
}

/** An embedder that parks until released, so a test can interleave writers. */
function gatedEmbedder() {
  const inner = new FakeEmbedder()
  let release!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const started = new Promise<void>((resolve) => { entered = resolve })
  const embedder = {
    model: 'gated',
    async embed(texts: string[]) {
      entered()
      await gate
      return inner.embed(texts)
    },
  }
  return { embedder, release, started }
}

function longText(paragraphs: number) {
  return Array.from({ length: paragraphs }, (_, i) => `Paragraph ${i} ` + 'notes about the project '.repeat(25)).join('\n\n')
}

describe('planIndexChanges (KNW-002, KNW-003)', () => {
  const doc = (sourceId: string, chunks: string[], metadata: Record<string, unknown> = { title: 't' }): KnowledgeDocument => ({
    sourceType: 'note', sourceId, title: 't', occurredAt: '2026-11-01T00:00:00.000Z', metadata, chunks: chunks.map((content) => ({ content })),
  })
  const stored = (sourceId: string, index: number, content: string, extra: Record<string, unknown> = {}) => ({
    source_id: sourceId, chunk_index: index, content_hash: hashContent(content), metadata: { title: 't' },
    occurred_at: '2026-11-01T00:00:00+00:00', embedded_at: '2026-11-01T00:00:00Z', ...extra,
  })

  it('TC-KNW-IDX-01: embeds only new or changed chunks and skips identical ones', () => {
    const plan = planIndexChanges(OWNER, ['n1'], new Map([['n1', doc('n1', ['a', 'b-changed', 'c'])]]), [
      stored('n1', 0, 'a'),
      stored('n1', 1, 'b'),
    ])
    expect(plan.embed.map((row) => [row.chunk_index, row.content])).toEqual([[1, 'b-changed'], [2, 'c']])
    expect(plan.stats).toMatchObject({ skippedUnchanged: 1, embeddedChunks: 2, deletedChunks: 0 })
    expect(plan.embed.every((row) => row.user_id === OWNER && row.content_hash === hashContent(row.content))).toBe(true)
  })

  it('TC-KNW-IDX-02: re-embeds an unchanged chunk that never got an embedding', () => {
    const plan = planIndexChanges(OWNER, ['n1'], new Map([['n1', doc('n1', ['a'])]]), [stored('n1', 0, 'a', { embedded_at: null })])
    expect(plan.embed).toHaveLength(1)
  })

  it('TC-KNW-IDX-03: patches metadata-only changes without an embedding call', () => {
    const plan = planIndexChanges(OWNER, ['n1'], new Map([['n1', doc('n1', ['a'], { title: 't', tags: ['x'] })]]), [stored('n1', 0, 'a')])
    expect(plan.embed).toHaveLength(0)
    expect(plan.metadataOnly).toHaveLength(1)
  })

  it('TC-KNW-IDX-04: truncates a shrunk source and removes a deleted one', () => {
    const plan = planIndexChanges(OWNER, ['n1', 'n2', 'n3'], new Map([['n1', doc('n1', ['a'])], ['n2', null]]), [
      stored('n1', 0, 'a'), stored('n1', 1, 'b'), stored('n1', 2, 'c'),
      stored('n2', 0, 'x'),
    ])
    expect([...plan.truncate]).toEqual([['n1', 1]])
    expect(plan.removeSources).toEqual(['n2'])
    expect(plan.stats.deletedChunks).toBe(3)
  })
})

describe('KnowledgeIndexer against an in-memory database', () => {
  it('TC-KNW-IDX-05: indexes, then skips unchanged work on a re-run (idempotent backfill)', async () => {
    const db = new FakeDb({ user_events: [event(EVENT_A), event(EVENT_B, { user_id: OTHER })] })
    const embedder = new FakeEmbedder()
    const indexer = new KnowledgeIndexer(db, embedder)

    const first = await indexer.indexSources(OWNER, 'calendar_event', [EVENT_A, EVENT_B])
    expect(first).toMatchObject({ sources: 1, embeddedChunks: 1 })
    const chunks = db.rows('knowledge_chunks')
    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toMatchObject({ user_id: OWNER, source_type: 'calendar_event', source_id: EVENT_A, chunk_index: 0 })
    expect(chunks[0].content).toContain('Grant check-in with Golden')
    expect(chunks[0].embedding).toMatch(/^\[/)
    // Another owner's event id is never loaded into this owner's index.
    expect(db.calls.filter((call) => call.table === 'user_events').every((call) => call.filters.includes(`eq:user_id=${OWNER}`))).toBe(true)

    const second = await indexer.indexSources(OWNER, 'calendar_event', [EVENT_A])
    expect(second).toMatchObject({ embeddedChunks: 0, skippedUnchanged: 1 })
    expect(embedder.calls).toBe(1)
  })

  it('TC-KNW-IDX-06: a canceled event loses its chunks; a shrunk note loses its tail', async () => {
    const db = new FakeDb({
      user_events: [event(EVENT_A)],
      notes: [{ id: NOTE, user_id: OWNER, title: 'Long note', plain_text: longText(30), meeting_id: null, occurred_at: null, updated_at: '2026-11-01T00:00:00Z', deleted_at: null, tags: [], course_name: null, archived_at: null }],
    })
    const indexer = new KnowledgeIndexer(db, new FakeEmbedder())
    await indexer.indexSources(OWNER, 'calendar_event', [EVENT_A])
    await indexer.indexSources(OWNER, 'note', [NOTE])
    const noteChunks = () => db.rows('knowledge_chunks').filter((row) => row.source_type === 'note')
    expect(noteChunks().length).toBeGreaterThan(2)

    db.rows('user_events')[0].status = 'canceled'
    db.rows('notes')[0].plain_text = longText(3)
    await indexer.indexSources(OWNER, 'calendar_event', [EVENT_A])
    const stats = await indexer.indexSources(OWNER, 'note', [NOTE])
    expect(db.rows('knowledge_chunks').filter((row) => row.source_type === 'calendar_event')).toHaveLength(0)
    expect(noteChunks().map((row) => row.chunk_index)).toEqual([0])
    expect(stats.deletedChunks).toBeGreaterThan(0)

    db.rows('notes')[0].deleted_at = '2026-11-02T00:00:00Z'
    await indexer.indexSources(OWNER, 'note', [NOTE])
    expect(noteChunks()).toHaveLength(0)
  })

  it('TC-KNW-IDX-07: batches embedding requests at <= 100 inputs', async () => {
    const events = Array.from({ length: 230 }, (_, i) => event(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, { title: `Event ${i}` }))
    const db = new FakeDb({ user_events: events })
    const embedder = new FakeEmbedder()
    const stats = await new KnowledgeIndexer(db, embedder).indexSources(OWNER, 'calendar_event', events.map((row) => row.id))
    expect(stats.embeddedChunks).toBe(230)
    expect(Math.max(...embedder.batches.map((batch) => batch.length))).toBeLessThanOrEqual(100)
    expect(db.rows('knowledge_chunks')).toHaveLength(230)
  })

  it('TC-KNW-IDX-08: dry run reports estimated tokens and writes nothing; no embedder = no writes', async () => {
    const db = new FakeDb({ user_events: [event(EVENT_A)] })
    const dry = await new KnowledgeIndexer(db, null).indexSources(OWNER, 'calendar_event', [EVENT_A], { dryRun: true })
    expect(dry.embeddedChunks).toBe(1)
    expect(dry.embeddedTokens).toBeGreaterThan(5)
    expect(db.rows('knowledge_chunks')).toHaveLength(0)
    await expect(new KnowledgeIndexer(db, null).indexSources(OWNER, 'calendar_event', [EVENT_A])).rejects.toThrow(/OPENAI_API_KEY/)
    const drained = await new KnowledgeIndexer(db, null).drainQueue({ userId: OWNER })
    expect(drained.processed).toBe(0)
  })

  it('TC-KNW-IDX-09: drains the queue and keeps entries re-enqueued while indexing', async () => {
    const db = new FakeDb({
      user_events: [event(EVENT_A), event(EVENT_B)],
      knowledge_index_queue: [
        { user_id: OWNER, source_type: 'calendar_event', source_id: EVENT_A, enqueued_at: '2026-11-01T00:00:00.000001+00:00', attempts: 0 },
        { user_id: OWNER, source_type: 'calendar_event', source_id: EVENT_B, enqueued_at: '2026-11-01T00:00:00.000002+00:00', attempts: 0 },
        { user_id: OTHER, source_type: 'note', source_id: NOTE, enqueued_at: '2026-11-01T00:00:00.000003+00:00', attempts: 0 },
      ],
    })
    const embedder = new FakeEmbedder()
    const indexer = new KnowledgeIndexer(db, embedder)
    // Simulate a trigger re-enqueueing EVENT_B while it is being embedded.
    const realEmbed = embedder.embed.bind(embedder)
    embedder.embed = async (texts: string[]) => {
      if (embedder.calls === 0) {
        db.rows('user_events').find((row) => row.id === EVENT_B)!.title = 'Renamed while indexing'
        triggerEnqueue(db, OWNER, 'calendar_event', EVENT_B)
      }
      return realEmbed(texts)
    }
    const result = await indexer.drainQueue({ userId: OWNER })
    // EVENT_A is written; EVENT_B's now-stale snapshot is refused and stays queued.
    expect(result.processed).toBe(1)
    expect(result.stats.staleSkipped).toBe(1)
    expect(result.remaining).toBe(true)
    expect(db.rows('knowledge_chunks').map((row) => row.source_id)).toEqual([EVENT_A])
    expect(db.rows('knowledge_index_queue').map((row) => row.source_id).sort()).toEqual([EVENT_B, NOTE].sort())
    // The next drain indexes the renamed event; the other owner's entry is untouched.
    await indexer.drainQueue({ userId: OWNER })
    expect(db.rows('knowledge_chunks').find((row) => row.source_id === EVENT_B)!.content).toContain('Renamed while indexing')
    expect(db.rows('knowledge_index_queue').map((row) => row.source_id)).toEqual([NOTE])
  })

  it('TC-KNW-IDX-10: a failed group records the error and attempt count', async () => {
    const db = new FakeDb({
      user_events: [event(EVENT_A)],
      knowledge_index_queue: [{ user_id: OWNER, source_type: 'calendar_event', source_id: EVENT_A, enqueued_at: 't1', attempts: 0 }],
    })
    db.failOn = { table: 'rpc', op: 'knowledge_apply_source', message: 'boom' }
    const result = await new KnowledgeIndexer(db, new FakeEmbedder()).drainQueue({ userId: OWNER })
    expect(result.failed).toBe(1)
    expect(db.rows('knowledge_index_queue')[0]).toMatchObject({ attempts: 1, last_error: 'boom', claim_token: null })
  })

  it('TC-KNW-IDX-11: removeOrphans deletes chunks whose source is no longer listed', async () => {
    const db = new FakeDb({ user_events: [event(EVENT_A), event(EVENT_B)] })
    const indexer = new KnowledgeIndexer(db, new FakeEmbedder())
    await indexer.indexSources(OWNER, 'calendar_event', [EVENT_A, EVENT_B])
    db.tables.user_events = db.rows('user_events').filter((row) => row.id !== EVENT_B)
    expect(await indexer.removeOrphans(OWNER, 'calendar_event', [EVENT_A], { dryRun: true })).toBe(1)
    expect(db.rows('knowledge_chunks')).toHaveLength(2)
    expect(await indexer.removeOrphans(OWNER, 'calendar_event', [EVENT_A])).toBe(1)
    expect(db.rows('knowledge_chunks').map((row) => row.source_id)).toEqual([EVENT_A])
  })

  it('TC-KNW-IDX-13: leaving a shared calendar removes its events from the index on the next run', async () => {
    const CAL = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c'
    const db = new FakeDb({
      user_events: [event(EVENT_A, { shared_calendar_id: CAL })],
      shared_calendars: [{ id: CAL, owner_id: OTHER }],
      shared_calendar_members: [{ calendar_id: CAL, user_id: OWNER, role: 'editor', accepted_at: '2026-10-01T00:00:00Z' }],
    })
    const indexer = new KnowledgeIndexer(db, new FakeEmbedder())
    await indexer.indexSources(OWNER, 'calendar_event', [EVENT_A])
    expect(db.rows('knowledge_chunks')).toHaveLength(1)
    db.tables.shared_calendar_members = []
    await indexer.indexSources(OWNER, 'calendar_event', [EVENT_A])
    expect(db.rows('knowledge_chunks')).toHaveLength(0)
  })

  it('TC-KNW-IDX-14: a slow worker holding an older snapshot never overwrites a newer indexed revision', async () => {
    const db = new FakeDb({ notes: [noteRow(NOTE, 'Revision one: the budget is frozen.')] })
    triggerEnqueue(db, OWNER, 'note', NOTE)
    const slow = gatedEmbedder()
    // Worker A claims the entry, loads revision one, and stalls in the embedding call.
    const workerA = new KnowledgeIndexer(db, slow.embedder).drainQueue({ userId: OWNER })
    await slow.started
    // The owner saves revision two; the trigger re-enqueues; worker B indexes it.
    db.rows('notes')[0].plain_text = 'Revision two: the budget is approved.'
    triggerEnqueue(db, OWNER, 'note', NOTE)
    const workerB = await new KnowledgeIndexer(db, new FakeEmbedder()).drainQueue({ userId: OWNER })
    expect(workerB.processed).toBe(1)
    // A finally finishes: its revision-one write must be refused.
    slow.release()
    await workerA
    const content = db.rows('knowledge_chunks').map((row) => row.content).join('\n')
    expect(content).toContain('Revision two')
    expect(content).not.toContain('Revision one')
  })

  it('TC-KNW-IDX-15: a write refused as stale leaves the entry queued, and the next drain indexes the new revision', async () => {
    const db = new FakeDb({ notes: [noteRow(NOTE, 'Revision one: the budget is frozen.')] })
    triggerEnqueue(db, OWNER, 'note', NOTE)
    const slow = gatedEmbedder()
    const worker = new KnowledgeIndexer(db, slow.embedder).indexSources(OWNER, 'note', [NOTE])
    await slow.started
    db.rows('notes')[0].plain_text = 'Revision two: the budget is approved.'
    triggerEnqueue(db, OWNER, 'note', NOTE)
    slow.release()
    await worker
    expect(db.rows('knowledge_chunks').map((row) => row.content).join('\n')).not.toContain('Revision one')
    expect(db.rows('knowledge_index_queue').map((row) => row.source_id)).toEqual([NOTE])
    await new KnowledgeIndexer(db, new FakeEmbedder()).drainQueue({ userId: OWNER })
    expect(db.rows('knowledge_chunks').map((row) => row.content).join('\n')).toContain('Revision two')
    expect(db.rows('knowledge_index_queue')).toHaveLength(0)
  })

  it('TC-KNW-IDX-16: a source that keeps failing stays pending and is retried with backoff once embeddings recover', async () => {
    const db = new FakeDb({ user_events: [event(EVENT_A)] })
    triggerEnqueue(db, OWNER, 'calendar_event', EVENT_A)
    const broken = { model: 'down', embed: async (): Promise<number[][]> => { throw new Error('503 upstream') } }
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      expect((await new KnowledgeIndexer(db, broken).drainQueue({ userId: OWNER })).failed).toBe(1)
      const row = db.rows('knowledge_index_queue')[0]
      expect(row).toMatchObject({ attempts: attempt, last_error: '503 upstream', claim_token: null })
      // Backed off: not retried until its next attempt is due.
      expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(Date.now())
      expect((await new KnowledgeIndexer(db, broken).drainQueue({ userId: OWNER })).failed).toBe(0)
      expect(await new KnowledgeIndexer(db, broken).pendingCount(OWNER)).toBe(1)
      row.next_attempt_at = new Date(Date.now() - 1_000).toISOString() // time passes
    }
    // The provider recovers: the next drain indexes it without any new edit.
    const indexer = new KnowledgeIndexer(db, new FakeEmbedder())
    expect((await indexer.drainQueue({ userId: OWNER })).processed).toBe(1)
    expect(db.rows('knowledge_chunks')).toHaveLength(1)
    expect(await indexer.pendingCount(OWNER)).toBe(0)
  })

  it('TC-KNW-IDX-17: backoff grows per attempt and is capped', () => {
    expect(retryDelayMs(1)).toBe(30_000)
    expect(retryDelayMs(2)).toBe(60_000)
    expect(retryDelayMs(5)).toBe(480_000)
    expect(retryDelayMs(50)).toBe(6 * 60 * 60 * 1000)
  })

  it('TC-KNW-IDX-12: removeOrphans never deletes a source that still exists, even from a truncated live list', async () => {
    const db = new FakeDb({ user_events: [event(EVENT_A), event(EVENT_B)] })
    const indexer = new KnowledgeIndexer(db, new FakeEmbedder())
    await indexer.indexSources(OWNER, 'calendar_event', [EVENT_A, EVENT_B])
    // A capped read listed only EVENT_A; EVENT_B is still live.
    expect(await indexer.removeOrphans(OWNER, 'calendar_event', [EVENT_A])).toBe(0)
    expect(db.rows('knowledge_chunks').map((row) => row.source_id).sort()).toEqual([EVENT_A, EVENT_B].sort())
  })
})
