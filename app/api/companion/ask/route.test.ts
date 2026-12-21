import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args) }))
const mockResolveTier = vi.fn()
const mockReserve = vi.fn()
const mockRefund = vi.fn()
const mockAsk = vi.fn()
const adminClient = { from: vi.fn(), rpc: vi.fn(), marker: 'admin' }

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => adminClient }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: (...args: unknown[]) => mockResolveTier(...args) }))
vi.mock('@/lib/billing/weeklyEntitlements', () => ({
  reserveWeeklyFeatureUsage: (...args: unknown[]) => mockReserve(...args),
  upstreamUsageAttemptKey: (prefix: string) => `${prefix}:fresh`,
  weeklyUsageLimitPayload: (decision: Record<string, unknown>) => ({ error: 'Weekly usage limit reached', code: 'USAGE_LIMIT_REACHED', tier: decision.tier }),
}))
vi.mock('@/lib/billing/weeklyEntitlementsServer', () => ({ safelyRefundWeeklyFeatureUsage: (...args: unknown[]) => mockRefund(...args) }))
vi.mock('@/lib/knowledge/embeddings', () => ({ createEmbeddingProvider: () => null }))
vi.mock('@/lib/knowledge/answer', () => ({
  KnowledgeAsker: class {
    constructor(public deps: unknown) {}
    ask(...args: unknown[]) { return mockAsk(...args) }
  },
}))

import { POST } from './route'

const ANSWER = {
  status: 'answered',
  response: {
    reply: 'On Nov 16 [M1], Isaac Golden recommended applying early.',
    meetings: [{ ref: 'M1', meeting_id: 'm-1', title: 'Meeting 11/16/2026', started_at: '2026-11-16T18:43:43Z', participants: [], app_link: '/notes/n-1', cited: true }],
    index_pending: false,
  },
}

const userClient = { marker: 'user' }
const request = (body: unknown) => new Request('http://localhost/api/companion/ask', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})

beforeEach(() => {
  vi.clearAllMocks()
  mockAuthenticateRequest.mockResolvedValue({ user: { id: 'user-1' }, supabase: userClient, authMode: 'cookie', scopes: ['*'] })
  mockResolveTier.mockResolvedValue('max')
  mockReserve.mockResolvedValue({ allowed: true, reservationId: 'res-1', idempotent: false, tier: 'max' })
  mockAsk.mockResolvedValue(ANSWER)
})

describe('POST /api/companion/ask (API-014)', () => {
  it('TC-ASK-API-01: answers for the signed-in owner and keeps the reserved AI call', async () => {
    const response = await POST(request({ question: '  What did Golden say I should do?  ' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, ...ANSWER.response })
    // Session auth only: API keys are not accepted on this route.
    expect(mockAuthenticateRequest).toHaveBeenCalledWith(expect.any(Request))
    expect(mockAuthenticateRequest.mock.calls[0]).toHaveLength(1)
    expect(mockResolveTier).toHaveBeenCalledWith('user-1')
    // The weekly AI quota is reserved on the user's own client.
    expect(mockReserve).toHaveBeenCalledWith(userClient, 'ai_scheduling', expect.objectContaining({
      idempotencyKey: 'knowledge-ask:fresh', metadata: { client: 'companion', feature: 'knowledge_ask' },
    }))
    expect(mockReserve.mock.calls[0][2]).not.toHaveProperty('trustedUserId')
    expect(mockAsk).toHaveBeenCalledWith('user-1', { question: 'What did Golden say I should do?', since: null, until: null })
    expect(mockRefund).not.toHaveBeenCalled()
  })

  it('TC-ASK-API-02: unauthenticated is 401, bad input 400, and neither reaches the plan or quota', async () => {
    mockAuthenticateRequest.mockResolvedValueOnce(null)
    expect((await POST(request({ question: 'x' }))).status).toBe(401)
    for (const body of ['not json', {}, { question: '' }, { question: 'x'.repeat(1_001) }, { question: 'x', since: '2026-11-02T00:00:00Z', until: '2026-11-01T00:00:00Z' }]) {
      expect((await POST(request(body))).status, JSON.stringify(body)).toBe(400)
    }
    expect(mockResolveTier).not.toHaveBeenCalled()
    expect(mockReserve).not.toHaveBeenCalled()
  })

  it('TC-ASK-API-03: asking is Pro-only like search (PRC-004): Free, Plus and Team Plus get 403 UPGRADE_REQUIRED; an unknown plan fails closed', async () => {
    for (const tier of ['free', 'pro', 'team_pro']) {
      mockResolveTier.mockResolvedValueOnce(tier)
      const response = await POST(request({ question: 'What did Golden say?' }))
      expect(response.status, tier).toBe(403)
      expect(await response.json(), tier).toMatchObject({
        code: 'UPGRADE_REQUIRED',
        feature: 'knowledge_search',
        tier,
        required_plan: 'max',
        required_plan_name: 'Pro',
        error: expect.stringContaining('ScholarCal Pro'),
        upgrade_url: 'http://localhost/pricing?checkout=max_monthly&source=api',
      })
    }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockResolveTier.mockRejectedValueOnce(new Error('BILLING_LOOKUP_FAILED'))
    const failed = await POST(request({ question: 'What did Golden say?' }))
    expect(failed.status).toBe(503)
    expect(await failed.json()).toMatchObject({ code: 'BILLING_LOOKUP_FAILED' })
    error.mockRestore()
    expect(mockReserve).not.toHaveBeenCalled()
    expect(mockAsk).not.toHaveBeenCalled()
  })

  it('TC-ASK-API-08: Pro, Team Pro and developer accounts can ask', async () => {
    for (const tier of ['max', 'team_max', 'dev']) {
      mockResolveTier.mockResolvedValueOnce(tier)
      expect((await POST(request({ question: 'What did Golden say?' }))).status, tier).toBe(200)
    }
    expect(mockAsk).toHaveBeenCalledTimes(3)
  })

  it('TC-ASK-API-04: an exhausted weekly quota is 429 without asking', async () => {
    mockReserve.mockResolvedValueOnce({ allowed: false, reservationId: null, tier: 'max', limit: 250 })
    const response = await POST(request({ question: 'What did Golden say?' }))
    expect(response.status).toBe(429)
    expect(await response.json()).toMatchObject({ code: 'USAGE_LIMIT_REACHED' })
    expect(mockAsk).not.toHaveBeenCalled()
  })

  it('TC-ASK-API-05: the reservation is refunded when no answer is produced or the ask fails', async () => {
    mockAsk.mockResolvedValueOnce({ status: 'fallback', response: { reply: 'list', meetings: [], index_pending: false } })
    expect((await POST(request({ question: 'q' }))).status).toBe(200)
    expect(mockRefund).toHaveBeenLastCalledWith('user-1', 'res-1', 'knowledge_ask_fallback')
    mockAsk.mockResolvedValueOnce({ status: 'no_match', response: { reply: 'none', meetings: [], index_pending: true } })
    expect(await (await POST(request({ question: 'q' }))).json()).toMatchObject({ index_pending: true })
    expect(mockRefund).toHaveBeenLastCalledWith('user-1', 'res-1', 'knowledge_ask_no_match')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockAsk.mockRejectedValueOnce(new Error('relation "knowledge_chunks" does not exist'))
    const failed = await POST(request({ question: 'q' }))
    expect(failed.status).toBe(500)
    expect(JSON.stringify(await failed.json())).not.toContain('knowledge_chunks')
    expect(mockRefund).toHaveBeenLastCalledWith('user-1', 'res-1', 'knowledge_ask_failed')
    expect(mockRefund).toHaveBeenCalledTimes(3)
    error.mockRestore()
  })
})
