import { beforeEach, describe, expect, it, vi } from 'vitest'

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: auth }))
const { adminDelete } = vi.hoisted(() => ({ adminDelete: vi.fn((..._args: unknown[]) => null as unknown) }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ delete: () => ({ eq: (c1: string, v1: unknown) => ({ neq: async (c2: string, v2: unknown) => { return { error: adminDelete(c1, v1, c2, v2) ?? null } } }) }) }) }),
}))

import { DELETE, GET, POST, PUT } from './route'

const url = 'https://scholarcal.com/api/notifications/live-activity'
const req = (method: string, body?: unknown) => new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) })
const hex = 'ab'.repeat(32)

function fakeDb(opts: { error?: unknown; setting?: unknown; noRow?: boolean } = {}) {
  const upsert = vi.fn(async () => ({ error: opts.error ?? null }))
  const del = vi.fn()
  const update = vi.fn((_patch: unknown) => ({ eq: () => ({ select: async () => ({ data: opts.error || opts.noRow ? [] : [{ user_id: 'u1' }], error: opts.error ?? null }) }) }))
  const insert = vi.fn((value: Record<string, unknown>) => ({ select: async () => ({ data: [{ user_id: value.user_id }], error: null }) }))
  const eq = vi.fn()
  const client = {
    from: vi.fn(() => {
      const q: any = { select: () => q, eq: (...args: unknown[]) => { eq(...args); return q }, maybeSingle: async () => ({ data: opts.setting ?? null, error: null }), upsert, update, insert,
        delete: () => ({ eq: (c: string, v: unknown) => ({ in: async (c2: string, v2: unknown) => { del(c, v, c2, v2); return { error: null } } }) }) }
      return q
    }),
  }
  return { client, upsert, update, insert, eq, del }
}

describe('/api/notifications/live-activity (NTF-017)', () => {
  beforeEach(() => auth.mockReset())

  it('TC-NTF017-03: registers push-to-start and per-activity tokens for the signed-in user only', async () => {
    auth.mockResolvedValueOnce(null)
    expect((await POST(req('POST', { kind: 'push_to_start', token: hex }))).status).toBe(401)

    const db = fakeDb()
    auth.mockResolvedValue({ user: { id: 'u1' }, supabase: db.client })
    expect((await POST(req('POST', { kind: 'push_to_start', token: hex.toUpperCase() }))).status).toBe(200)
    expect(db.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ user_id: 'u1', kind: 'push_to_start', token: hex, event_id: null, enabled: true }), { onConflict: 'user_id,token' })
    expect((await POST(req('POST', { kind: 'activity', token: hex, event_id: 'evt-1' }))).status).toBe(200)
    expect(db.upsert).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'activity', event_id: 'evt-1' }), { onConflict: 'user_id,token' })
    // An activity token must name its event; tokens are hex only.
    expect((await POST(req('POST', { kind: 'activity', token: hex }))).status).toBe(400)
    expect((await POST(req('POST', { kind: 'push_to_start', token: 'not hex!' }))).status).toBe(400)
    expect((await POST(req('POST', { kind: 'alert', token: hex }))).status).toBe(400)
    expect(db.upsert).toHaveBeenCalledTimes(2)
  })

  it('TC-NTF021-05: logs every refused registration with its reason and never the token', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    auth.mockResolvedValueOnce(null)
    await POST(req('POST', { kind: 'push_to_start', token: hex }))
    auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: fakeDb().client })
    await POST(req('POST', { kind: 'push_to_start', token: 'not hex!' }))
    auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: fakeDb({ error: { code: '42501', message: 'denied' } }).client })
    expect((await POST(req('POST', { kind: 'push_to_start', token: hex }))).status).toBe(503)
    expect(warn.mock.calls.map((call) => (call[1] as { code: string }).code)).toEqual(['UNAUTHORIZED', 'VALIDATION_FAILED', 'TOKEN_SAVE_FAILED'])
    expect(JSON.stringify(warn.mock.calls)).not.toContain(hex)
    warn.mockRestore()
  })

  it('TC-NTF017-04: the countdown banner setting defaults on, saves, and reports a pending migration', async () => {
    auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: fakeDb().client })
    expect(await (await GET(req('GET'))).json()).toEqual({ enabled: true })
    auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: fakeDb({ setting: { live_activity_countdown: false } }).client })
    expect(await (await GET(req('GET'))).json()).toEqual({ enabled: false })

    const db = fakeDb()
    auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: db.client })
    expect((await PUT(req('PUT', { enabled: false }))).status).toBe(200)
    expect(db.update).toHaveBeenCalledWith({ live_activity_countdown: false })
    expect(db.insert).not.toHaveBeenCalled()
    // TC-NTF017-17: no settings row yet: one is created, so the next GET reads the saved value.
    const fresh = fakeDb({ noRow: true })
    auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: fresh.client })
    expect((await PUT(req('PUT', { enabled: false }))).status).toBe(200)
    expect(fresh.insert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'u1', live_activity_countdown: false }))
    auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: db.client })
    expect((await PUT(req('PUT', { enabled: 'no' }))).status).toBe(400)

    auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: fakeDb({ error: { code: '42P01', message: 'relation "live_activity_tokens" does not exist' } }).client })
    const response = await POST(req('POST', { kind: 'push_to_start', token: hex }))
    expect([response.status, (await response.json()).code]).toEqual([503, 'MIGRATION_PENDING'])
  })

  it('TC-NTF017-11: a token belongs to one account: registering releases it from others, and sign-out releases it', async () => {
    const db = fakeDb()
    auth.mockResolvedValue({ user: { id: 'u2' }, supabase: db.client })
    expect((await POST(req('POST', { kind: 'push_to_start', token: hex }))).status).toBe(200)
    expect(adminDelete).toHaveBeenCalledWith('token', hex, 'user_id', 'u2')
    expect((await DELETE(req('DELETE', { tokens: [hex.toUpperCase()] }))).status).toBe(200)
    expect(db.del).toHaveBeenCalledWith('user_id', 'u2', 'token', [hex])
    expect((await DELETE(req('DELETE', { tokens: [] }))).status).toBe(400)
    // If the token cannot be taken from the previous account, registration fails (and the app retries).
    adminDelete.mockReturnValueOnce({ message: 'boom' })
    const failed = await POST(req('POST', { kind: 'push_to_start', token: hex }))
    expect([failed.status, (await failed.json()).code]).toEqual([503, 'TOKEN_TRANSFER_FAILED'])
    expect(db.del).toHaveBeenLastCalledWith('user_id', 'u2', 'token', [hex])
    auth.mockResolvedValueOnce(null)
    expect((await DELETE(req('DELETE', { tokens: [hex] }))).status).toBe(401)
  })
})
