import { beforeEach, describe, expect, it, vi } from 'vitest'

const validateKey = vi.hoisted(() => vi.fn())
const requireScope = vi.hoisted(() => vi.fn())

type Result = { data: unknown; error: unknown }
const state = vi.hoisted(() => ({
  ownedCalendars: [] as unknown[],
  memberships: [] as unknown[],
  insertResult: { data: null, error: null } as Result,
  memberError: null as unknown,
  inserts: [] as Array<{ table: string; payload: unknown }>,
  deletes: [] as string[],
}))

function builder(table: string) {
  let selectResult: Result = { data: [], error: null }
  if (table === 'shared_calendars') selectResult = { data: state.ownedCalendars, error: null }
  if (table === 'shared_calendar_members') selectResult = { data: state.memberships, error: null }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    not: vi.fn(() => chain),
    insert: vi.fn((payload: unknown) => {
      state.inserts.push({ table, payload })
      chain.single = vi.fn(() => Promise.resolve(state.insertResult))
      return chain
    }),
    upsert: vi.fn((payload: unknown) => {
      state.inserts.push({ table, payload })
      return Promise.resolve({ data: null, error: state.memberError })
    }),
    delete: vi.fn(() => {
      state.deletes.push(table)
      return chain
    }),
    single: vi.fn(() => Promise.resolve(state.insertResult)),
    then: (resolve: (value: Result) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(selectResult).then(resolve, reject),
  }
  return chain
}

const db = vi.hoisted(() => ({ from: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }))
vi.mock('@/lib/auth/apiKey', () => ({ validateApiKeyFromHeader: validateKey, requireScope }))

import { GET, POST } from './route'

const BUSINESS_ID = '33333333-3333-3333-3333-333333333333'
const headers = { Authorization: 'Bearer sc-test', 'Content-Type': 'application/json' }
const post = (body: unknown) => new Request('https://scholarcal.com/api/public/v1/calendars', {
  method: 'POST', headers, body: JSON.stringify(body),
})

beforeEach(() => {
  vi.clearAllMocks()
  db.from.mockImplementation((table: string) => builder(table))
  validateKey.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read', 'agent:write'] })
  requireScope.mockReturnValue(true)
  state.ownedCalendars = []
  state.memberships = []
  state.insertResult = { data: { id: BUSINESS_ID, name: 'Business', color: '#0ea5e9', description: null }, error: null }
  state.memberError = null
  state.inserts = []
  state.deletes = []
})

describe('GET /api/public/v1/calendars', () => {
  it('401 without a valid key', async () => {
    validateKey.mockResolvedValue(null)
    const res = await GET(new Request('https://scholarcal.com/api/public/v1/calendars'))
    expect(res.status).toBe(401)
  })

  it('403 without agent:read', async () => {
    requireScope.mockReturnValue(false)
    const res = await GET(new Request('https://scholarcal.com/api/public/v1/calendars', { headers }))
    expect(res.status).toBe(403)
    expect(requireScope).toHaveBeenCalledWith(expect.any(Array), 'agent:read')
  })

  it('lists Personal first, then owned and accepted shared calendars, filtered by the owner', async () => {
    state.ownedCalendars = [{ id: BUSINESS_ID, name: 'Business', color: '#0ea5e9', description: null }]
    state.memberships = [{ role: 'viewer', accepted_at: '2026-01-01', shared_calendars: { id: 'cal-team', name: 'Team', color: null, description: null } }]
    const res = await GET(new Request('https://scholarcal.com/api/public/v1/calendars', { headers }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.map((c: { id: string }) => c.id)).toEqual(['personal', BUSINESS_ID, 'cal-team'])
    expect(body.data[0]).toMatchObject({ kind: 'personal', is_default: true, writable: true })
    expect(body.data[1]).toMatchObject({ kind: 'shared', role: 'owner', writable: true })
    expect(body.data[2]).toMatchObject({ role: 'viewer', writable: false })
  })
})

describe('POST /api/public/v1/calendars', () => {
  it('403 without agent:write', async () => {
    requireScope.mockImplementation((_scopes: string[], scope: string) => scope !== 'agent:write')
    const res = await POST(post({ name: 'Business' }))
    expect(res.status).toBe(403)
    expect(state.inserts).toHaveLength(0)
  })

  it('400 on an empty name or bad color', async () => {
    expect((await POST(post({ name: '   ' }))).status).toBe(400)
    expect((await POST(post({ name: 'Business', color: 'blue' }))).status).toBe(400)
  })

  it('creates the calendar with an owner membership → 201', async () => {
    const res = await POST(post({ name: ' Business ', color: '#0ea5e9' }))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toMatchObject({ success: true, created: true, data: { id: BUSINESS_ID, name: 'Business', role: 'owner' } })
    expect(state.inserts).toEqual(expect.arrayContaining([
      { table: 'shared_calendars', payload: expect.objectContaining({ name: 'Business', owner_id: 'user-1', color: '#0ea5e9' }) },
      { table: 'shared_calendar_members', payload: expect.objectContaining({ calendar_id: BUSINESS_ID, user_id: 'user-1', role: 'owner' }) },
    ]))
  })

  it('is idempotent by name: an existing owned calendar is returned with 200, nothing inserted', async () => {
    state.ownedCalendars = [{ id: BUSINESS_ID, name: 'Business', color: '#0ea5e9', description: null }]
    const res = await POST(post({ name: 'business' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ created: false, data: { id: BUSINESS_ID } })
    expect(state.inserts).toHaveLength(0)
  })

  it('rolls the calendar back when the owner membership cannot be written', async () => {
    state.memberError = { message: 'membership failed' }
    const res = await POST(post({ name: 'Business' }))
    expect(res.status).toBe(500)
    expect(state.deletes).toContain('shared_calendars')
  })
})
