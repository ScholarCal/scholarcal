import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockDispatch = vi.fn()
const mockAdmin = {}

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockAdmin }))
vi.mock('@/lib/notifications/dispatchWorker', () => ({
  dispatchDueNotifications: (...args: any[]) => mockDispatch(...args),
}))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  process.env.INTERNAL_API_KEY = 'test-key'
  delete process.env.CRON_SECRET
  mockDispatch.mockResolvedValue({
    scanned: 2,
    processed: 2,
    sent: 2,
    retrying: 0,
    dead_letter: 0,
    expired: 0,
    deferred: 0,
    obsolete: 0,
    failed: 0,
  })
})

describe('POST /api/reminders/dispatch', () => {
  it('TC-REM-DIS-01: rejects unauthorized requests', async () => {
    const res = await POST(new Request('http://localhost/api/reminders/dispatch', { method: 'POST', body: '{}' }))
    expect(res.status).toBe(401)
    expect(mockDispatch).not.toHaveBeenCalled()
  })

  it('TC-REM-DIS-02: delegates an authorized batch to the leased worker', async () => {
    const res = await POST(new Request('http://localhost/api/reminders/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-api-key': 'test-key' },
      body: JSON.stringify({ limit: 50, now_iso: '2026-03-02T18:00:00.000Z' }),
    }))

    expect(res.status).toBe(200)
    expect(mockDispatch).toHaveBeenCalledWith({
      db: mockAdmin,
      limit: 50,
      now: new Date('2026-03-02T18:00:00.000Z'),
      schedulerId: 'api-reminders-dispatch',
    })
    expect((await res.json()).data.sent).toBe(2)
  })

  it('TC-REM-DIS-03: exposes worker/claim failures instead of reporting success', async () => {
    mockDispatch.mockRejectedValue(new Error('Notification claim failed: RPC unavailable'))
    const res = await POST(new Request('http://localhost/api/reminders/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-api-key': 'test-key' },
      body: '{}',
    }))
    expect(res.status).toBe(500)
    expect((await res.json()).code).toBe('DISPATCH_FAILED')
  })

  it('TC-REM-DIS-04: accepts the configured cron bearer', async () => {
    process.env.CRON_SECRET = 'cron-secret'
    const res = await POST(new Request('http://localhost/api/reminders/dispatch', {
      method: 'POST',
      headers: { authorization: 'Bearer cron-secret' },
      body: '{}',
    }))
    expect(res.status).toBe(200)
  })
})
