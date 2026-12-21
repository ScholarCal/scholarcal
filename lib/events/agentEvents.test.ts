import { describe, expect, it } from 'vitest'
import { listAgentEvents, MAX_AGENT_EVENT_LIST } from './agentEvents'

/**
 * Transport that behaves like PostgREST behind a `max_rows` cap: `limit` can
 * only lower the page, never raise it past the cap, while `count: 'exact'`
 * still reports every matching row.
 */
function cappedDb(matching: number, cap: number) {
  const calls: { select?: unknown[]; limit?: number } = {}
  const rows = Array.from({ length: matching }, (_, index) => ({
    id: `evt-${index}`,
    title: `Event ${index}`,
    start_time: new Date(Date.UTC(2026, 6, 1, 0, index)).toISOString(),
    end_time: new Date(Date.UTC(2026, 6, 1, 0, index + 1)).toISOString(),
    status: 'confirmed',
    shared_calendar_id: null,
  }))
  const builder: any = {
    select: (...args: unknown[]) => { calls.select = args; return builder },
    or: () => builder,
    neq: () => builder,
    lt: () => builder,
    gt: () => builder,
    order: () => builder,
    limit: (value: number) => { calls.limit = value; return builder },
    then: (resolve: any, reject: any) => {
      const wantsCount = (calls.select?.[1] as { count?: string } | undefined)?.count === 'exact'
      const page = rows.slice(0, Math.min(cap, calls.limit ?? Infinity))
      return Promise.resolve({ data: page, count: wantsCount ? rows.length : null, error: null }).then(resolve, reject)
    },
  }
  return { db: { from: () => builder }, calls }
}

const RANGE = { start: '2026-07-01T00:00:00.000Z', end: '2026-08-01T00:00:00.000Z', personalOnly: true }

describe('listAgentEvents truncation', () => {
  it('TC-AEV-01: flags truncation when the transport caps rows below the requested limit', async () => {
    const { db, calls } = cappedDb(7, 3)
    const result = await listAgentEvents(db, 'user-1', RANGE)
    expect(calls.select?.[1]).toEqual({ count: 'exact' })
    expect(result.events).toHaveLength(3)
    expect(result.truncated).toBe(true)
    expect(result.total).toBe(7)
  })

  it('TC-AEV-02: flags truncation at the default 1000-row API cap', async () => {
    const { db } = cappedDb(MAX_AGENT_EVENT_LIST + 100, 1000)
    const result = await listAgentEvents(db, 'user-1', RANGE)
    expect(result.events).toHaveLength(MAX_AGENT_EVENT_LIST)
    expect(result.truncated).toBe(true)
  })

  it('TC-AEV-03: a complete result is not truncated', async () => {
    const { db } = cappedDb(3, 3)
    const result = await listAgentEvents(db, 'user-1', RANGE)
    expect(result).toMatchObject({ truncated: false, total: 3 })
    expect(result.events.map((event) => event.id)).toEqual(['evt-0', 'evt-1', 'evt-2'])
  })
})
