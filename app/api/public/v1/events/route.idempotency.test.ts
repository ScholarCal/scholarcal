import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateApiKey } from '@/lib/auth/apiKey'

/**
 * Stateful in-memory store: create → (update | cancel) → retry must resolve
 * through the immutable event_commands row, not user_events.last_command_id,
 * which later PATCH/DELETE commands overwrite.
 */
type Row = Record<string, any>
let tables: Record<string, Row[]>
let idCounter = 0
let failUserEventReads = false

function query(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select'
  let payload: Row[] = []
  let patch: Row = {}
  const rows = () => (tables[table] ??= [])
  const run = (): { data: any; error: null } => {
    if (op === 'insert' || op === 'upsert') {
      const inserted = payload.map((row) => ({ id: row.id ?? `${table}-${++idCounter}`, status: 'confirmed', version: 1, ...row }))
      rows().push(...inserted)
      return { data: inserted, error: null }
    }
    const matched = table === 'api_keys' ? rows() : rows().filter((row) => filters.every((f) => f(row)))
    if (op === 'update') {
      for (const row of matched) Object.assign(row, patch)
      return { data: matched, error: null }
    }
    if (op === 'delete') {
      tables[table] = rows().filter((row) => !matched.includes(row))
      return { data: matched, error: null }
    }
    return { data: matched, error: null }
  }
  const builder: any = {
    select: () => builder,
    insert: (value: Row | Row[]) => { op = 'insert'; payload = Array.isArray(value) ? value : [value]; return builder },
    upsert: (value: Row | Row[]) => { op = 'upsert'; payload = Array.isArray(value) ? value : [value]; return builder },
    update: (value: Row) => { op = 'update'; patch = value; return builder },
    delete: () => { op = 'delete'; return builder },
    eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder },
    neq: (column: string, value: unknown) => { filters.push((row) => row[column] !== value); return builder },
    in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return builder },
    lt: (column: string, value: string) => { filters.push((row) => row[column] < value); return builder },
    gt: (column: string, value: string) => { filters.push((row) => row[column] > value); return builder },
    or: () => builder,
    not: () => builder,
    is: () => builder,
    order: () => builder,
    limit: () => builder,
    single: () => Promise.resolve((() => { const r = run(); return { data: r.data[0] ?? null, error: null } })()),
    maybeSingle: () => Promise.resolve((() => {
      if (failUserEventReads && table === 'user_events' && op === 'select') return { data: null, error: { message: 'statement timeout' } }
      const r = run(); return { data: r.data[0] ?? null, error: null }
    })()),
    then: (resolve: any, reject: any) => Promise.resolve(run()).then(resolve, reject),
  }
  return builder
}

const rpc = vi.fn(async (name: string, args: Row) => {
  if (name !== 'claim_event_command_for_user') return { data: null, error: { code: 'PGRST202', message: 'not found' } }
  const commands = (tables.event_commands ??= [])
  const existing = commands.find((row) => row.user_id === args.p_user_id && row.idempotency_key === args.p_idempotency_key)
  if (!existing) {
    const row = { id: `cmd-${++idCounter}`, user_id: args.p_user_id, idempotency_key: args.p_idempotency_key, operation: args.p_operation, status: 'processing', user_event_id: null, receipt: {} }
    commands.push(row)
    return { data: [{ claimed: true, command_id: row.id, command_status: row.status, user_event_id: null, receipt: {} }], error: null }
  }
  if (existing.operation !== args.p_operation) return { data: null, error: { code: '22023', message: 'IDEMPOTENCY_KEY_OPERATION_MISMATCH' } }
  if (existing.status === 'failed') {
    existing.status = 'processing'
    return { data: [{ claimed: true, command_id: existing.id, command_status: 'processing', user_event_id: existing.user_event_id, receipt: existing.receipt }], error: null }
  }
  return { data: [{ claimed: false, command_id: existing.id, command_status: existing.status, user_event_id: existing.user_event_id, receipt: existing.receipt }], error: null }
})

const db = { from: (table: string) => query(table), rpc, auth: { getUser: vi.fn() } }
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }))

import { POST } from './route'

const { key: VALID_KEY } = generateApiKey()
const CREATE_KEY = '7f6c2f1e-1a52-4c8e-9a66-1f1f3b9d2c11'
const LATER_KEY = '0b9d1f6e-2c3a-4a4b-8f0e-5d6c7b8a9e10'
const BODY = {
  title: 'Advisor meeting',
  start_time: '2026-07-15T15:00:00.000Z',
  end_time: '2026-07-15T15:30:00.000Z',
  idempotency_key: CREATE_KEY,
}

function create(body: Row = BODY) {
  return POST(new Request('https://example.com/api/public/v1/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${VALID_KEY}` },
    body: JSON.stringify(body),
  }))
}

const liveEvents = () => (tables.user_events ?? []).filter((row) => row.user_id === 'user-1')

beforeEach(() => {
  idCounter = 0
  failUserEventReads = false
  tables = {
    api_keys: [{ id: 'key-1', user_id: 'user-1', scopes: ['agent:read', 'agent:write'], revoked_at: null, expires_at: null }],
    user_settings: [{ user_id: 'user-1', timezone: 'UTC' }],
  }
  rpc.mockClear()
})

describe('POST /api/public/v1/events create idempotency survives later commands', () => {
  it('TC-PV-22: create → cancel (different key) → retry replays the canceled original, no new event', async () => {
    const first = await create()
    expect(first.status).toBe(201)
    const eventId = (await first.json()).data.id
    expect(tables.event_commands).toEqual([expect.objectContaining({ idempotency_key: CREATE_KEY, user_event_id: eventId, status: 'committed' })])

    // What DELETE /events/:id does: cancel and overwrite last_command_id.
    Object.assign(liveEvents()[0], { status: 'canceled', last_command_id: LATER_KEY, version: 2 })

    const retry = await create()
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ idempotent: true, data: { id: eventId, status: 'canceled' } })
    expect(liveEvents()).toHaveLength(1)
  })

  it('TC-PV-23: create → update (retime, different key) → retry replays the updated original', async () => {
    const first = await create()
    const eventId = (await first.json()).data.id

    // What PATCH /events/:id does: retime and overwrite last_command_id.
    Object.assign(liveEvents()[0], {
      start_time: '2026-07-16T15:00:00.000Z',
      end_time: '2026-07-16T16:00:00.000Z',
      last_command_id: LATER_KEY,
      version: 2,
    })

    const retry = await create()
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ idempotent: true, data: { id: eventId, start_time: '2026-07-16T15:00:00.000Z' } })
    expect(liveEvents()).toHaveLength(1)
  })

  it('TC-PV-24: reusing a key that belongs to a different operation is 409 and writes nothing', async () => {
    tables.event_commands = [{ id: 'cmd-x', user_id: 'user-1', idempotency_key: CREATE_KEY, operation: 'cancel', status: 'committed', user_event_id: null, receipt: {} }]
    const res = await create()
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' })
    expect(liveEvents()).toHaveLength(0)
  })

  it('TC-PV-25: a conflicted create marks the command failed so a forced retry can proceed', async () => {
    tables.user_events = [{ id: 'busy', user_id: 'user-1', title: 'Busy', status: 'confirmed', start_time: '2026-07-15T15:10:00.000Z', end_time: '2026-07-15T15:20:00.000Z' }]
    const conflicted = await create()
    expect(conflicted.status).toBe(409)
    expect(tables.event_commands[0]).toMatchObject({ status: 'failed' })

    const forced = await create({ ...BODY, force: true })
    expect(forced.status).toBe(201)
    expect(tables.event_commands[0]).toMatchObject({ status: 'committed' })
  })

  it('TC-PV-26: a failed replay lookup is a retryable 503, not a claim that the event is gone', async () => {
    expect((await create()).status).toBe(201)
    failUserEventReads = true
    const retry = await create()
    expect(retry.status).toBe(503)
    expect((await retry.json()).code).toBe('REPLAY_LOOKUP_FAILED')
    failUserEventReads = false
    expect(liveEvents()).toHaveLength(1)
  })
})
