import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockSweep = vi.fn()
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ admin: true }) }))
vi.mock('@/lib/study/studyDeck', () => ({ runStudyNudgeSweep: (...args: unknown[]) => mockSweep(...args) }))

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('INTERNAL_API_KEY', 'internal-test-key')
  vi.stubEnv('CRON_SECRET', 'cron-test-secret')
  mockSweep.mockResolvedValue({ candidates: 1, in_slot: 1, planned: 1, enqueued: 2, skipped_no_cards: 0, failed: 0 })
})
afterEach(() => vi.unstubAllEnvs())

describe('/api/cron/study-nudges (STD-004)', () => {
  it('TC-STD-CRON-01 refuses callers without the internal key or cron secret', async () => {
    expect((await GET(new Request('https://scholarcal.com/api/cron/study-nudges'))).status).toBe(401)
    expect((await GET(new Request('https://scholarcal.com/api/cron/study-nudges', { headers: { 'x-internal-api-key': 'wrong' } }))).status).toBe(401)
    expect(mockSweep).not.toHaveBeenCalled()
  })

  it('TC-STD-CRON-02 runs the sweep on the service-role client for pg_cron and Vercel cron', async () => {
    const internal = await GET(new Request('https://scholarcal.com/api/cron/study-nudges', { headers: { 'x-internal-api-key': 'internal-test-key' } }))
    expect(internal.status).toBe(200)
    expect(await internal.json()).toMatchObject({ success: true, enqueued: 2 })
    const cron = await GET(new Request('https://scholarcal.com/api/cron/study-nudges', { headers: { authorization: 'Bearer cron-test-secret' } }))
    expect(cron.status).toBe(200)
    expect(mockSweep).toHaveBeenCalledWith({ db: { admin: true } })
  })

  it('TC-STD-CRON-03 accepts the cron secret in the x-internal-api-key header, as the other pg_cron jobs send it', async () => {
    const res = await GET(new Request('https://scholarcal.com/api/cron/study-nudges', { headers: { 'x-internal-api-key': 'cron-test-secret' } }))
    expect(res.status).toBe(200)
    expect(mockSweep).toHaveBeenCalledOnce()
  })
})
