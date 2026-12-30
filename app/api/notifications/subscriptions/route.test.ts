import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockSelect = vi.fn()
const mockEq = vi.fn()
const mockOrder = vi.fn()
const mockUpsert = vi.fn()
const mockDelete = vi.fn()

const mockFrom = vi.fn((table: string) => {
  if (table !== 'notification_subscriptions') throw new Error(`unexpected table ${table}`)
  return {
    select: mockSelect,
    upsert: mockUpsert,
    delete: mockDelete,
  }
})

const mockRpc = vi.fn()
const mockSupabase = {
  rpc: mockRpc,
  auth: { getUser: mockGetUser },
  from: mockFrom,
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve(mockSupabase),
}))

const adminDelete = vi.fn()
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: () => ({ delete: adminDelete }) }),
}))

import { DELETE, GET, POST } from './route'

/** A delete().eq().eq()... chain that records its filters and resolves to `result`. */
function deleteChain(result: Record<string, unknown>, filters: Array<[string, string, unknown]>) {
  const chain: any = {
    eq: (column: string, value: unknown) => { filters.push(['eq', column, value]); return chain },
    neq: (column: string, value: unknown) => { filters.push(['neq', column, value]); return chain },
    select: () => ({ maybeSingle: () => Promise.resolve(result) }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  }
  return chain
}
let userDeletes: Array<[string, string, unknown]> = []
let adminDeletes: Array<[string, string, unknown]> = []


beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })

  mockSelect.mockReturnValue({ eq: mockEq })
  mockEq.mockReturnValue({ order: mockOrder })
  mockOrder.mockResolvedValue({ data: [{ id: 'sub-1' }], error: null })

  mockUpsert.mockReturnValue({ select: () => ({ single: () => Promise.resolve({ data: { id: 'sub-1' }, error: null }) }) })
  userDeletes = []
  adminDeletes = []
  adminDelete.mockImplementation(() => deleteChain({ error: null }, adminDeletes))
  mockDelete.mockImplementation(() => deleteChain({ data: { id: 'sub-1' }, error: null }, userDeletes))
})

describe('notifications subscriptions routes', () => {
  it('TC-NOTIF-API-01: GET requires auth', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null })

    const res = await GET(new Request('http://localhost/api/notifications/subscriptions'))
    expect(res.status).toBe(401)
  })

  it('TC-NOTIF-API-02: GET returns user-scoped subscriptions', async () => {
    const res = await GET(new Request('http://localhost/api/notifications/subscriptions'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data).toHaveLength(1)
  })

  it('TC-NOTIF-API-03: POST validates payload and upserts', async () => {
    const res = await POST(new Request('http://localhost/api/notifications/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'web_push', endpoint: 'https://push.example.com/a', keys: { p256dh: 'x', auth: 'y' } }),
    }))

    expect(res.status).toBe(200)
    expect(mockUpsert).toHaveBeenCalled()
  })

  it('TC-NOTIF-API-04: stores a native device token without web-push keys', async () => {
    const token = 'fcm-native-device-registration-token'
    const res = await POST(new Request('http://localhost/api/notifications/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'mobile_push',
        provider: 'fcm',
        token,
        device_label: 'Pixel 9',
      }),
    }))

    expect(res.status).toBe(200)
    expect(mockUpsert).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'mobile_push',
      provider: 'fcm',
      endpoint: token,
      p256dh: null,
      auth: null,
    }), { onConflict: 'user_id,endpoint' })
  })

  it('TC-NTF011-16: re-registering a known token is an idempotent upsert that re-enables the row', async () => {
    const token = 'a'.repeat(64)
    const send = () => POST(new Request('http://localhost/api/notifications/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'mobile_push', provider: 'apns', token, device_label: 'ios ScholarCal app' }),
    }))

    expect((await send()).status).toBe(200)
    expect((await send()).status).toBe(200)

    expect(mockUpsert).toHaveBeenCalledTimes(2)
    for (const [row, options] of mockUpsert.mock.calls) {
      // A row the dispatcher retired (enabled=false) comes back to life when
      // the app re-registers the same token, instead of a duplicate insert.
      expect(row).toEqual(expect.objectContaining({ user_id: 'user-1', endpoint: token, provider: 'apns', enabled: true }))
      expect(options).toEqual({ onConflict: 'user_id,endpoint' })
    }
  })

  const TOKEN = 'b'.repeat(64)
  const remove = (body: unknown) => DELETE(new Request('http://localhost/api/notifications/subscriptions', {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }))

  it('TC-NTF022-01: a phone signing out releases its own token, for this account only; releasing an unknown token succeeds', async () => {
    mockDelete.mockImplementationOnce(() => deleteChain({ data: null, error: null }, userDeletes))
    const res = await remove({ token: TOKEN })
    expect(res.status).toBe(200)
    expect(userDeletes).toEqual([['eq', 'user_id', 'user-1'], ['eq', 'channel', 'mobile_push'], ['eq', 'endpoint', TOKEN]])
    // Deleting by row id still works, and both at once or neither is refused.
    expect((await remove({ id: '11111111-1111-4111-8111-111111111111' })).status).toBe(200)
    expect((await remove({ id: '11111111-1111-4111-8111-111111111111', token: TOKEN })).status).toBe(400)
    expect((await remove({})).status).toBe(400)
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    expect((await remove({ token: TOKEN })).status).toBe(401)
  })
})

describe('NTF-026 one phone belongs to one account', () => {
  const register = (body: Record<string, unknown>) => POST(new Request('http://localhost/api/notifications/subscriptions', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }))
  const phone = { channel: 'mobile_push', provider: 'apns', token: 'apns-device-token-for-one-phone' }

  it('NTF-027: rotates APNs tokens by installation and keeps account transfer scoped to the new token', async () => {
    const installation_id = '11111111-1111-4111-8111-111111111111'
    mockRpc.mockReturnValue({ single: async () => ({ data: { id: 'sub-1' }, error: null }) })
    for (const token of [phone.token, 'replacement-token-for-phone']) {
      expect((await register({ ...phone, installation_id, token, device_label: 'ios ScholarCal app' })).status).toBe(200)
      expect(mockRpc).toHaveBeenLastCalledWith('register_apns_installation', {
        p_installation_id: installation_id, p_endpoint: token, p_device_label: 'ios ScholarCal app', p_enabled: true,
      })
      expect(adminDeletes).toContainEqual(['eq', 'endpoint', token])
    }
    expect(mockUpsert).not.toHaveBeenCalled()
  })

  it('TC-NTF-026-06: registering a phone removes it from every other account', async () => {
    expect((await register(phone)).status).toBe(200)
    expect(adminDeletes).toEqual([['eq', 'channel', 'mobile_push'], ['eq', 'endpoint', phone.token], ['neq', 'user_id', 'user-1']])
    expect(userDeletes).toEqual([])
  })

  it('TC-NTF-026-07: if that fails, this registration is dropped too and the app is told to retry', async () => {
    adminDelete.mockImplementation(() => deleteChain({ error: { message: 'down' } }, adminDeletes))
    expect((await register(phone)).status).toBe(503)
    expect(userDeletes).toEqual([['eq', 'user_id', 'user-1'], ['eq', 'endpoint', phone.token]])
  })

  it('TC-NTF-026-08: a browser subscription is left alone', async () => {
    expect((await register({ channel: 'web_push', endpoint: 'https://push.example.com/a', keys: { p256dh: 'x', auth: 'y' } })).status).toBe(200)
    expect(adminDelete).not.toHaveBeenCalled()
  })
})
