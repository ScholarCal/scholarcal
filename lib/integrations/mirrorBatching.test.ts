import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { ExistingMirrorLinks } from './existingMirrorLinks'
import { IngestAuditBatch } from './ingestAuditBatch'

function linksDatabase(rows: Array<{ external_event_id: string }>, cap = 1000, failPage?: number) {
  const pages: Array<{ ids: string[]; start: number; end: number }> = []
  const db = { from: vi.fn(() => {
    let ids: string[] = []
    const q: any = {
      select: vi.fn(() => q),
      in: (_: string, values: string[]) => { ids = values; return q },
      order: vi.fn(() => q),
      range: async (start: number, end: number) => {
        pages.push({ ids, start, end })
        return {
          data: rows.filter(row => ids.includes(row.external_event_id)).slice(start, Math.min(end + 1, start + cap)),
          error: pages.length === failPage ? { message: 'link read failed' } : null,
        }
      },
    }
    return q
  }) }
  return { db: db as unknown as SupabaseClient<Database>, pages }
}

describe('ACC-PERF-006 existing mirror links', () => {
  it('batches 250 unique IDs into bounded reads and does no work for empty input', async () => {
    const { db, pages } = linksDatabase([])
    const reader = new ExistingMirrorLinks(db)
    expect((await reader.load([])).error).toBeNull()
    expect(pages).toHaveLength(0)
    await reader.load([...Array.from({ length: 250 }, (_, i) => String(i)), '0'])
    expect(pages.map(page => page.ids.length)).toEqual([100, 100, 50])
  })

  it('reads to exhaustion even when API cap is smaller and several links point to one external event', async () => {
    const { db, pages } = linksDatabase([
      { external_event_id: 'a' }, { external_event_id: 'a' }, { external_event_id: 'b' },
    ], 1)
    const result = await new ExistingMirrorLinks(db).load(['a', 'b'])
    expect(result).toEqual({ ids: new Set(['a', 'b']), error: null })
    expect(pages.map(page => page.start)).toEqual([0, 1, 2, 3])
  })

  it('does not expose incomplete results after a later page fails', async () => {
    const { db } = linksDatabase([{ external_event_id: 'a' }, { external_event_id: 'b' }], 1, 2)
    expect(await new ExistingMirrorLinks(db).load(['a', 'b']))
      .toEqual({ ids: new Set(), error: 'Failed to query existing event links: link read failed' })
  })
})

describe('ACC-PERF-006 ingest audits', () => {
  it('flushes groups of 100 with a final remainder and preserves each audit payload', async () => {
    const insert = vi.fn(async () => ({ error: null }))
    const from = vi.fn(() => ({ insert }))
    const writer = new IngestAuditBatch({ from } as unknown as SupabaseClient<Database>)
    for (let i = 0; i < 205; i++) await writer.record({
      user_id: 'owner', entity_type: 'external_event', entity_id: String(i),
      event_type: 'ingest', actor_type: 'system', subject_id: String(i),
      subject_table: 'external_events', payload: { title: 'Event ' + i },
    })
    expect(insert.mock.calls).toHaveLength(2)
    expect(await writer.finish()).toEqual([])
    expect(insert.mock.calls.map((call: any) => call[0].length)).toEqual([100, 100, 5])
    expect(insert.mock.calls.flatMap((call: any) => call[0]).map(row => row.subject_id))
      .toEqual(Array.from({ length: 205 }, (_, i) => String(i)))
    await writer.finish()
    expect(insert).toHaveBeenCalledTimes(3)
  })

  it('reports audit failures and does not retry ambiguous writes', async () => {
    const insert = vi.fn(async () => ({ error: { message: 'audit unavailable' } }))
    const writer = new IngestAuditBatch({ from: () => ({ insert }) } as unknown as SupabaseClient<Database>)
    await writer.record({
      user_id: 'owner', entity_type: 'external_event', entity_id: 'a',
      event_type: 'ingest', actor_type: 'system', subject_id: 'a',
      subject_table: 'external_events', payload: {},
    })
    expect(await writer.finish()).toEqual(['Failed to insert audit_events: audit unavailable'])
    expect(insert).toHaveBeenCalledTimes(1)
  })
})
