import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...args: unknown[]) => mockValidateApiKeyFromHeader(...args),
  requireScope: (...args: unknown[]) => mockRequireScope(...args),
}))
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

const request = (body: unknown, key = 'Bearer sc-test-key') => new Request('http://localhost/api/public/v1/ask', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: key },
  body: JSON.stringify(body),
})

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockImplementation((scopes: string[], scope: string) => scopes.includes(scope))
  mockResolveTier.mockResolvedValue('max')
  mockReserve.mockResolvedValue({ allowed: true, reservationId: 'res-2', idempotent: false, tier: 'max' })
  mockAsk.mockResolvedValue(ANSWER)
})

describe('POST /api/public/v1/ask (API-014)', () => {
  it('TC-ASK-API-06: answers for the key owner with an agent:read key; quota reserved for that owner', async () => {
    const response = await POST(request({ question: 'What did Golden say I should do?', since: '2026-10-01T00:00:00Z' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, ...ANSWER.response })
    expect(mockRequireScope).toHaveBeenCalledWith(['agent:read'], 'agent:read')
    expect(mockReserve).toHaveBeenCalledWith(adminClient, 'ai_scheduling', expect.objectContaining({ trustedUserId: 'user-1', metadata: { client: 'public_api', feature: 'knowledge_ask' } }))
    expect(mockAsk).toHaveBeenCalledWith('user-1', { question: 'What did Golden say I should do?', since: '2026-10-01T00:00:00Z', until: null })
  })

  it('TC-ASK-API-07: invalid key 401, missing agent:read 403, Free and Plus 403 UPGRADE_REQUIRED (Pro-only, PRC-004)', async () => {
    mockValidateApiKeyFromHeader.mockResolvedValueOnce(null)
    expect((await POST(request({ question: 'q' }, 'Bearer nope'))).status).toBe(401)
    mockValidateApiKeyFromHeader.mockResolvedValueOnce({ userId: 'user-1', scopes: ['agent:write'] })
    expect((await POST(request({ question: 'q' }))).status).toBe(403)
    expect(mockResolveTier).not.toHaveBeenCalled()
    for (const tier of ['free', 'pro']) {
      mockResolveTier.mockResolvedValueOnce(tier)
      const denied = await POST(request({ question: 'q' }))
      expect(denied.status, tier).toBe(403)
      expect(await denied.json(), tier).toMatchObject({
        code: 'UPGRADE_REQUIRED',
        feature: 'knowledge_search',
        required_plan_name: 'Pro',
        upgrade_url: 'http://localhost/pricing?checkout=max_monthly&source=api',
      })
    }
    expect(mockReserve).not.toHaveBeenCalled()
    expect(mockAsk).not.toHaveBeenCalled()
  })
})
