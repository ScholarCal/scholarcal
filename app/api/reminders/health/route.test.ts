import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ rpc }),
}))

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  process.env.INTERNAL_API_KEY = 'health-key'
  rpc.mockResolvedValue({
    data: {
      configured: true,
      healthy: true,
      last_heartbeat_at: '2026-07-15T12:00:00.000Z',
      pending: 0,
      retry: 0,
      dead_letter: 0,
    },
    error: null,
  })
})

describe('GET /api/reminders/health', () => {
  it('TC-NOTIF-HEALTH-01: requires internal authorization', async () => {
    const response = await GET(new Request('https://scholarcal.com/api/reminders/health'))
    expect(response.status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('TC-NOTIF-HEALTH-02: reports a recent configured scheduler as healthy', async () => {
    const response = await GET(new Request('https://scholarcal.com/api/reminders/health', {
      headers: { 'x-internal-api-key': 'health-key' },
    }))
    expect(response.status).toBe(200)
    expect((await response.json()).healthy).toBe(true)
  })

  it('TC-NOTIF-HEALTH-03: makes missing cron/heartbeat an unhealthy service result', async () => {
    rpc.mockResolvedValueOnce({ data: { configured: false, healthy: false }, error: null })
    const response = await GET(new Request('https://scholarcal.com/api/reminders/health', {
      headers: { 'x-internal-api-key': 'health-key' },
    }))
    expect(response.status).toBe(503)
  })
})
