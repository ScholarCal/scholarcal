import { beforeEach, describe, expect, it, vi } from 'vitest'

const { auth, tier, prepare, reserve } = vi.hoisted(() => ({ auth: vi.fn(), tier: vi.fn(), prepare: vi.fn(), reserve: vi.fn() }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: auth }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: tier }))
vi.mock('@/lib/companion/prepService', () => ({ prepareCards: prepare }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('@/lib/knowledge/embeddings', () => ({ createEmbeddingProvider: () => null }))
vi.mock('@/lib/billing/weeklyEntitlements', () => ({ reserveWeeklyFeatureUsage: reserve, upstreamUsageAttemptKey: (p: string) => p + ':k' }))
vi.mock('@/lib/billing/weeklyEntitlementsServer', () => ({ safelyRefundWeeklyFeatureUsage: vi.fn() }))

import { GET } from './route'

const url = (extra = '') => new Request('https://scholarcal.com/api/companion/prep?event_id=evt-1&title=COP3410C%20Midterm%202&start=2026-11-19T20:00:00Z' + extra)

describe('GET /api/companion/prep (CMP-010)', () => {
  beforeEach(() => { auth.mockReset(); tier.mockReset(); prepare.mockReset() })

  it('TC-CMP-PREP-GATE-01: needs a session and the Pro (or dev) plan', async () => {
    auth.mockResolvedValueOnce(null)
    expect((await GET(url())).status).toBe(401)
    for (const [plan, status] of [['free', 403], ['pro', 403], ['team_pro', 403], ['max', 200], ['team_max', 200], ['dev', 200]] as const) {
      auth.mockResolvedValueOnce({ user: { id: 'u1' }, supabase: {} })
      tier.mockResolvedValueOnce(plan)
      prepare.mockResolvedValueOnce({ status: 'no_notes', hash: null })
      const response = await GET(url())
      expect([plan, response.status]).toEqual([plan, status])
      if (status === 403) expect((await response.json()).code).toBe('UPGRADE_REQUIRED')
    }
  })

  it('validates the event and passes the cached hash through', async () => {
    auth.mockResolvedValue({ user: { id: 'u1' }, supabase: {} })
    tier.mockResolvedValue('dev')
    expect((await GET(new Request('https://scholarcal.com/api/companion/prep?event_id=x&title=Quiz&start=tomorrow'))).status).toBe(400)
    prepare.mockResolvedValueOnce({ status: 'unchanged', hash: 'abc' })
    const response = await GET(url('&have=abc&course=COP3410C'))
    expect(await response.json()).toEqual({ status: 'unchanged', hash: 'abc', cards: [], kind: 'exam' })
    expect(prepare.mock.calls[0].slice(0, 4)).toEqual(['u1', expect.objectContaining({ id: 'evt-1', course_context_code: 'COP3410C' }), 'exam', 'abc'])
    prepare.mockResolvedValueOnce({ status: 'quota' })
    expect((await GET(url())).status).toBe(429)
    // A personal block gets no cards and no search.
    prepare.mockClear()
    const personal = await GET(new Request('https://scholarcal.com/api/companion/prep?event_id=x&title=Biz%3A%20Calls&start=2026-11-19T20:00:00Z'))
    expect(await personal.json()).toEqual({ status: 'no_notes', hash: null, cards: [] })
    expect(prepare).not.toHaveBeenCalled()
  })
})
