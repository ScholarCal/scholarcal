import { beforeEach, describe, expect, it, vi } from 'vitest'

const { dispatchMock, rpcMock, adminMock } = vi.hoisted(() => ({
  dispatchMock: vi.fn(),
  rpcMock: vi.fn(),
  adminMock: { rpc: vi.fn() },
}))
adminMock.rpc = rpcMock
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn(() => adminMock) }))
vi.mock('@/lib/scheduling/providerOperationWorker', () => ({ dispatchDueProviderOperations: dispatchMock }))

import { GET, POST } from './route'

describe('calendar provider operation dispatcher', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = 'calendar-cron'
    delete process.env.INTERNAL_API_KEY
    rpcMock.mockResolvedValue({ data: null, error: null })
    dispatchMock.mockResolvedValue({ claimed: 1, succeeded: 1, retry: 0, failed: 0, results: [] })
  })

  it('rejects public dispatch attempts', async () => {
    expect((await GET(new Request('http://localhost/api/calendar-operations/dispatch'))).status).toBe(401)
    expect(dispatchMock).not.toHaveBeenCalled()
  })

  it('dispatches with cron authorization and a bounded limit', async () => {
    const response = await POST(new Request('http://localhost/api/calendar-operations/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer calendar-cron', 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 10, now_iso: '2026-07-15T18:00:00.000Z' }),
    }))
    expect(response.status).toBe(200)
    expect(dispatchMock).toHaveBeenCalledWith(expect.objectContaining({
      db: adminMock,
      workerId: 'api-calendar-provider-dispatch',
      limit: 10,
    }))
    expect(rpcMock).toHaveBeenNthCalledWith(1, 'heartbeat_provider_operation_scheduler', expect.objectContaining({
      p_scheduler_id: 'api-calendar-provider-dispatch',
      p_phase: 'started',
    }))
    expect(rpcMock).toHaveBeenNthCalledWith(2, 'heartbeat_provider_operation_scheduler', expect.objectContaining({
      p_phase: 'completed',
      p_metrics: expect.objectContaining({ succeeded: 1 }),
    }))
  })

  it('accepts the Vault-backed internal key used by pg_net', async () => {
    process.env.INTERNAL_API_KEY = 'vault-internal-key'
    const response = await POST(new Request('http://localhost/api/calendar-operations/dispatch', {
      method: 'POST',
      headers: { 'x-internal-api-key': 'vault-internal-key', 'content-type': 'application/json' },
      body: '{}',
    }))
    expect(response.status).toBe(200)
    expect(dispatchMock).toHaveBeenCalledOnce()
  })

  it('validates dispatcher input', async () => {
    const response = await POST(new Request('http://localhost/api/calendar-operations/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer calendar-cron', 'content-type': 'application/json' },
      body: JSON.stringify({ limit: 1000 }),
    }))
    expect(response.status).toBe(400)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('rejects malformed JSON without claiming provider work', async () => {
    const response = await POST(new Request('http://localhost/api/calendar-operations/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer calendar-cron', 'content-type': 'application/json' },
      body: '{broken',
    }))
    expect(response.status).toBe(400)
    expect((await response.json()).code).toBe('MALFORMED_JSON')
    expect(dispatchMock).not.toHaveBeenCalled()
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('records a failed heartbeat and exposes worker failures', async () => {
    dispatchMock.mockRejectedValueOnce(new Error('Provider claim RPC unavailable'))
    const response = await POST(new Request('http://localhost/api/calendar-operations/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer calendar-cron', 'content-type': 'application/json' },
      body: '{}',
    }))

    expect(response.status).toBe(500)
    expect((await response.json()).code).toBe('DISPATCH_FAILED')
    expect(rpcMock).toHaveBeenLastCalledWith('heartbeat_provider_operation_scheduler', expect.objectContaining({
      p_phase: 'failed',
      p_error: 'Provider claim RPC unavailable',
    }))
  })

  it('does not dispatch when the scheduler heartbeat contract is unavailable', async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'function missing' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'function missing' } })
    const response = await POST(new Request('http://localhost/api/calendar-operations/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer calendar-cron', 'content-type': 'application/json' },
      body: '{}',
    }))

    expect(response.status).toBe(500)
    expect(dispatchMock).not.toHaveBeenCalled()
  })
})
