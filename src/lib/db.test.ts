import { beforeEach, describe, expect, it, vi } from 'vitest'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key'

/**
 * Records the table and the filters every query applied.
 *
 * The filters are the point. These helpers run on a service-role client, which
 * bypasses RLS, so a query that forgets `user_id` reaches every user's rows.
 */
type Call = { table: string; filters: Array<[string, unknown]>; payload?: unknown }
const calls: Call[] = []
let nextResult: { data: unknown; error: unknown } = { data: null, error: null }

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from(table: string) {
      const call: Call = { table, filters: [] }
      calls.push(call)
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const method of ['select', 'order', 'neq', 'limit']) chain[method] = self
      chain.eq = (column: string, value: unknown) => { call.filters.push([column, value]); return chain }
      chain.insert = (rows: unknown) => { call.payload = rows; return chain }
      chain.update = (patch: unknown) => { call.payload = patch; return chain }
      chain.delete = () => chain
      chain.single = async () => nextResult
      chain.maybeSingle = async () => nextResult
      chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(nextResult).then(resolve)
      return chain
    },
  }),
}))

import { createEvent, deleteEvent, getEventById, getEvents, updateEvent } from './db'

const USER = 'user-ethan'
const OTHER = 'user-hanna'

beforeEach(() => {
  calls.length = 0
  nextResult = { data: null, error: null }
})

describe('table', () => {
  it('TC-DB-01: queries user_events, not the legacy events table', async () => {
    // `events` is the pre-user_events table; no migration creates it, so every
    // request through /api/events/[id] returned a 500.
    nextResult = { data: null, error: null }
    await getEventById('evt-1', USER)
    await deleteEvent('evt-1', USER)
    await updateEvent('evt-1', { title: 'x' }, USER)
    expect(calls.map((c) => c.table)).toEqual(['user_events', 'user_events', 'user_events'])
  })
})

describe('ownership scoping', () => {
  it('TC-DB-02: every read and write filters on user_id', async () => {
    await getEventById('evt-1', USER)
    await updateEvent('evt-1', { title: 'x' }, USER)
    await deleteEvent('evt-1', USER)
    await getEvents(USER)

    for (const call of calls) {
      expect(call.filters, JSON.stringify(call)).toContainEqual(['user_id', USER])
    }
  })

  it('TC-DB-03: another user’s event reads as not found, not forbidden', async () => {
    // Same answer for "absent" and "not yours" — a 403 would confirm the id.
    nextResult = { data: null, error: null }
    expect(await getEventById('evt-belonging-to-hanna', USER)).toBeNull()
  })

  it('TC-DB-04: an update that matches nothing returns null so the route 404s', async () => {
    nextResult = { data: null, error: null }
    expect(await updateEvent('evt-1', { title: 'x' }, OTHER)).toBeNull()
  })

  it('TC-DB-05: a delete that matches nothing reports false', async () => {
    nextResult = { data: [], error: null }
    expect(await deleteEvent('evt-1', OTHER)).toBe(false)

    nextResult = { data: [{ id: 'evt-1' }], error: null }
    expect(await deleteEvent('evt-1', USER)).toBe(true)
  })

  it('TC-DB-06: create stamps the owner', async () => {
    nextResult = { data: { id: 'evt-1' }, error: null }
    await createEvent({ title: 'Dinner' }, USER)
    expect(calls[0].payload).toEqual([{ title: 'Dinner', user_id: USER }])
  })
})

describe('update payload', () => {
  it('TC-DB-07: refuses to reassign ownership', async () => {
    // An unfiltered spread would let a caller hand their event to someone else.
    nextResult = { data: { id: 'evt-1' }, error: null }
    await updateEvent('evt-1', { title: 'x', user_id: OTHER }, USER)
    expect(calls[0].payload).not.toHaveProperty('user_id')
    expect(calls[0].payload).toHaveProperty('title', 'x')
  })

  it('TC-DB-08: drops unknown fields rather than passing them through', async () => {
    nextResult = { data: { id: 'evt-1' }, error: null }
    await updateEvent('evt-1', { title: 'x', version: 99, id: 'other' }, USER)
    expect(calls[0].payload).not.toHaveProperty('version')
    expect(calls[0].payload).not.toHaveProperty('id')
  })

  it('TC-DB-09: an empty patch reads the event back instead of writing', async () => {
    nextResult = { data: { id: 'evt-1', user_id: USER }, error: null }
    await updateEvent('evt-1', { nonsense: true }, USER)
    // A select, not an update — payload stays unset.
    expect(calls[0].payload).toBeUndefined()
  })
})

describe('errors', () => {
  it('TC-DB-10: a database error propagates so the route can 500', async () => {
    nextResult = { data: null, error: new Error('connection lost') }
    await expect(getEventById('evt-1', USER)).rejects.toThrow('connection lost')
  })
})
