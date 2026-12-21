import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  deliver: vi.fn(),
}))

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: mocks.authenticateRequest }))
vi.mock('@/lib/notifications/dispatchPush', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications/dispatchPush')>()),
  deliverPushSubscription: mocks.deliver,
}))

import { POST } from './route'

const APNS_TOKEN = 'b'.repeat(64)
const WEB_ENDPOINT = 'https://web.push.apple.com/secret-endpoint-path'

function fakeDb({
  rows = [] as any[],
  rpcResult = { data: 0, error: null } as { data: unknown; error: unknown },
} = {}) {
  const query: any = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.in = vi.fn(() => query)
  query.limit = vi.fn(async () => ({ data: rows, error: null }))
  const updateEq: any = vi.fn(() => updateChain)
  const updateChain: any = { eq: updateEq, error: null }
  const update = vi.fn(() => updateChain)
  return {
    db: {
      rpc: vi.fn(async () => rpcResult),
      from: vi.fn((table: string) => {
        if (table !== 'notification_subscriptions') throw new Error(`unexpected table ${table}`)
        return { ...query, update }
      }),
    },
    query,
    update,
    updateEq,
  }
}

function request() {
  return new Request('http://localhost/api/notifications/test', { method: 'POST' })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('POST /api/notifications/test (NTF-012)', () => {
  it('TC-NTF012-01: requires a signed-in session', async () => {
    mocks.authenticateRequest.mockResolvedValue(null)
    const res = await POST(request())
    expect(res.status).toBe(401)
    // Session only: no API-key scope is offered, so API keys are rejected.
    expect(mocks.authenticateRequest).toHaveBeenCalledWith(expect.any(Request))
    expect(mocks.authenticateRequest.mock.calls[0]).toHaveLength(1)
  })

  it('TC-NTF012-02: returns 429 with Retry-After once the 3-per-10-minutes budget is spent', async () => {
    const { db } = fakeDb({ rpcResult: { data: 420, error: null } })
    mocks.authenticateRequest.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })

    const res = await POST(request())
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('420')
    expect(await res.json()).toMatchObject({ code: 'TEST_NOTIFICATION_RATE_LIMITED', retry_after_seconds: 420 })
    expect(db.rpc).toHaveBeenCalledWith('consume_notification_test_budget')
    expect(mocks.deliver).not.toHaveBeenCalled()
  })

  it('TC-NTF012-03: fails closed when the budget cannot be checked', async () => {
    const { db } = fakeDb({ rpcResult: { data: null, error: { code: '57014', message: 'canceling statement' } } })
    mocks.authenticateRequest.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    const res = await POST(request())
    expect(res.status).toBe(503)
    expect(mocks.deliver).not.toHaveBeenCalled()
  })

  it('TC-NTF012-04: sends to each enabled device through the shared delivery code and reports per-device results without tokens', async () => {
    const { db, query, update, updateEq } = fakeDb({
      rows: [
        { id: 'sub-ios', channel: 'mobile_push', provider: 'apns', endpoint: APNS_TOKEN, p256dh: null, auth: null, device_label: 'ios ScholarCal app' },
        { id: 'sub-web', channel: 'web_push', provider: 'webpush', endpoint: WEB_ENDPOINT, p256dh: 'p256dh-key-value', auth: 'auth-secret-value', device_label: null },
      ],
    })
    mocks.authenticateRequest.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    mocks.deliver
      .mockResolvedValueOnce({ success: false, provider_message_id: null, error: 'BadDeviceToken', disable_subscription: true, permanent: true, error_code: 'APNS_BAD_DEVICE_TOKEN' })
      .mockResolvedValueOnce({ success: false, provider_message_id: null, error: `Received unexpected response code 410 from ${WEB_ENDPOINT}`, disable_subscription: false })

    const res = await POST(request())
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(query.eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(query.eq).toHaveBeenCalledWith('enabled', true)
    expect(mocks.deliver).toHaveBeenCalledTimes(2)
    expect(mocks.deliver.mock.calls[0][1]).toMatchObject({ title: 'ScholarCal test notification', data: expect.objectContaining({ kind: 'test_notification' }) })

    expect(body).toEqual({
      success: false,
      sent: 0,
      notifications: 1,
      results: [
        { subscription_id: 'sub-ios', channel: 'mobile_push', provider: 'apns', device_label: 'ios ScholarCal app', ok: false, reason: 'APNS_BAD_DEVICE_TOKEN', message: 'BadDeviceToken', disabled: true },
        { subscription_id: 'sub-web', channel: 'web_push', provider: 'webpush', device_label: null, ok: false, reason: 'PUSH_PROVIDER_ERROR', message: 'Received unexpected response code 410 from [redacted]', disabled: false },
      ],
    })
    const serialized = JSON.stringify(body)
    for (const secret of [APNS_TOKEN, WEB_ENDPOINT, 'p256dh-key-value', 'auth-secret-value']) {
      expect(serialized).not.toContain(secret)
    }
    // The dead APNs token is retired exactly like the dispatcher would.
    expect(update).toHaveBeenCalledWith({ enabled: false })
    expect(updateEq).toHaveBeenCalledWith('endpoint', APNS_TOKEN)
  })

  it('TC-NTF019-06: sends the requested type, and rejects an unknown one before spending the budget', async () => {
    const { db } = fakeDb({
      rows: [{ id: 'sub-ios', channel: 'mobile_push', provider: 'apns', endpoint: APNS_TOKEN, p256dh: null, auth: null, device_label: 'ios ScholarCal app' }],
    })
    mocks.authenticateRequest.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    mocks.deliver.mockResolvedValue({ success: true, provider_message_id: 'apns-1', error: null, disable_subscription: false })
    const post = (variant: string) => POST(new Request('http://localhost/api/notifications/test', { method: 'POST', body: JSON.stringify({ variant }) }))

    const body = await (await post('event_soon')).json()
    expect(body).toMatchObject({ success: true, sent: 1, notifications: 1 })
    expect(mocks.deliver.mock.calls[0][1]).toMatchObject({ title: 'Reminder: Physics lecture', data: expect.objectContaining({ kind: 'event_reminder' }) })

    const all = await (await post('all')).json()
    expect(all.notifications).toBeGreaterThan(1)
    expect(mocks.deliver).toHaveBeenCalledTimes(1 + all.notifications)

    const rpcCalls = db.rpc.mock.calls.length
    const bad = await post('nope')
    expect(bad.status).toBe(400)
    expect((await bad.json()).code).toBe('TEST_NOTIFICATION_VARIANT_UNKNOWN')
    expect(db.rpc.mock.calls.length).toBe(rpcCalls)
  })

  it('TC-NTF012-05: reports success per device', async () => {
    const { db } = fakeDb({
      rows: [{ id: 'sub-ios', channel: 'mobile_push', provider: 'apns', endpoint: APNS_TOKEN, p256dh: null, auth: null, device_label: 'ios ScholarCal app' }],
    })
    mocks.authenticateRequest.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    mocks.deliver.mockResolvedValueOnce({ success: true, provider_message_id: 'apns-1', error: null, disable_subscription: false })

    const body = await (await POST(request())).json()
    expect(body).toMatchObject({ success: true, sent: 1, results: [{ subscription_id: 'sub-ios', ok: true, reason: null, message: null, disabled: false }] })
  })

  it('TC-NTF012-06: explains when no device is registered', async () => {
    const { db } = fakeDb({ rows: [] })
    mocks.authenticateRequest.mockResolvedValue({ supabase: db, user: { id: 'user-1' } })
    const body = await (await POST(request())).json()
    expect(body).toMatchObject({ success: false, sent: 0, results: [], code: 'PUSH_PERMISSION_REQUIRED' })
    expect(mocks.deliver).not.toHaveBeenCalled()
  })
})
