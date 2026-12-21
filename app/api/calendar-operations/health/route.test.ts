import { beforeEach, describe, expect, it, vi } from 'vitest'

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc: rpcMock }),
}))

import { GET } from './route'

describe('GET /api/calendar-operations/health', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.INTERNAL_API_KEY = 'health-key'
    delete process.env.CRON_SECRET
    rpcMock.mockResolvedValue({
      data: {
        configured: true,
        app_url_configured: true,
        internal_key_configured: true,
        healthy: true,
        last_completed_at: '2026-07-15T12:00:00.000Z',
        due: 0,
        retry: 0,
        failed: 0,
      },
      error: null,
    })
  })

  it('TC-PROVIDER-HEALTH-01: requires internal authorization', async () => {
    const response = await GET(new Request('https://scholarcal.com/api/calendar-operations/health'))
    expect(response.status).toBe(401)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('TC-PROVIDER-HEALTH-02: returns queue metrics for a recent configured dispatcher', async () => {
    const response = await GET(new Request('https://scholarcal.com/api/calendar-operations/health', {
      headers: { 'x-internal-api-key': 'health-key' },
    }))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ healthy: true, data: { due: 0, failed: 0 } })
    expect(rpcMock).toHaveBeenCalledWith('provider_operation_scheduler_health', expect.objectContaining({
      p_now: expect.any(String),
    }))
  })

  it('TC-PROVIDER-HEALTH-03: is explicitly unhealthy until cron, secrets, and heartbeat exist', async () => {
    rpcMock.mockResolvedValueOnce({
      data: {
        configured: false,
        app_url_configured: false,
        internal_key_configured: false,
        healthy: false,
        last_completed_at: null,
        due: 2,
      },
      error: null,
    })
    const response = await GET(new Request('https://scholarcal.com/api/calendar-operations/health', {
      headers: { 'x-internal-api-key': 'health-key' },
    }))
    expect(response.status).toBe(503)
    expect((await response.json()).healthy).toBe(false)
  })

  it('TC-PROVIDER-HEALTH-04: exposes health RPC failures instead of guessing healthy', async () => {
    rpcMock.mockResolvedValueOnce({ data: null, error: { message: 'RPC unavailable' } })
    const response = await GET(new Request('https://scholarcal.com/api/calendar-operations/health', {
      headers: { 'x-internal-api-key': 'health-key' },
    }))
    expect(response.status).toBe(500)
    expect((await response.json()).code).toBe('PROVIDER_OPERATION_SCHEDULER_HEALTH_FAILED')
  })

  it('TC-PROVIDER-HEALTH-05: returns 503 when due work has exceeded the queue-health policy', async () => {
    rpcMock.mockResolvedValueOnce({
      data: {
        configured: true,
        credential_pair_configured: true,
        healthy: false,
        queue_healthy: false,
        due: 3,
        oldest_due_at: '2026-07-15T11:50:00.000Z',
        due_backlog_threshold_seconds: 300,
      },
      error: null,
    })

    const response = await GET(new Request('https://scholarcal.com/api/calendar-operations/health', {
      headers: { 'x-internal-api-key': 'health-key' },
    }))
    const body = await response.json()
    expect(response.status).toBe(503)
    expect(body).toMatchObject({
      healthy: false,
      data: { queue_healthy: false, due: 3, due_backlog_threshold_seconds: 300 },
    })
  })
})
