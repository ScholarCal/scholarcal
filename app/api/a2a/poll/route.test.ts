import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ poll: vi.fn(async () => [{ id: 'task-1' }]) }))
vi.mock('@/lib/a2a/outbound', () => ({ pollOutboundA2ATasks: mocks.poll }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))

import { GET, POST } from './route'

const CRON = 'cron-secret-value'

describe('POST /api/a2a/poll', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.CRON_SECRET = CRON
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
  })
  afterEach(() => { delete process.env.CRON_SECRET })

  const call = (headers: Record<string, string>) =>
    POST(new Request('https://scholarcal.com/api/a2a/poll', { method: 'POST', headers, body: '{}' }))

  it('TC-A2A-P1: accepts the header the database cron sends', async () => {
    // Nothing polled outbound proposals because no scheduler could authenticate:
    // Vercel's cron slots are full, and pg_cron sends x-internal-api-key.
    const response = await call({ 'x-internal-api-key': CRON })
    expect(response.status).toBe(200)
    expect(mocks.poll).toHaveBeenCalledOnce()
  })

  it('TC-A2A-P2: still accepts a bearer token', async () => {
    expect((await call({ authorization: `Bearer ${CRON}` })).status).toBe(200)
  })

  it('TC-A2A-P3: refuses a wrong or missing key', async () => {
    expect((await call({ 'x-internal-api-key': 'nope' })).status).toBe(401)
    expect((await call({})).status).toBe(401)
    expect((await GET(new Request('https://scholarcal.com/api/a2a/poll'))).status).toBe(401)
    expect(mocks.poll).not.toHaveBeenCalled()
  })
})
