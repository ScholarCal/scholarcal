import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGate = vi.fn()
const mockReserve = vi.fn()
const mockRefund = vi.fn()
vi.mock('@/lib/billing/knowledgeSearchGate', () => ({ knowledgeSearchGate: (...args: unknown[]) => mockGate(...args) }))
vi.mock('@/lib/billing/weeklyEntitlements', () => ({
  reserveWeeklyFeatureUsage: (...args: unknown[]) => mockReserve(...args),
  upstreamUsageAttemptKey: (prefix: string) => `${prefix}:fresh`,
  weeklyUsageLimitPayload: () => ({ code: 'USAGE_LIMIT_REACHED' }),
}))
vi.mock('@/lib/billing/weeklyEntitlementsServer', () => ({ safelyRefundWeeklyFeatureUsage: (...args: unknown[]) => mockRefund(...args) }))
const rpc = vi.fn()
const shadow = vi.fn()
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc }) }))
vi.mock('@/lib/credits/meterCheckpoints', () => ({ meterAiScheduling: (...args: unknown[]) => shadow(...args) }))
vi.mock('@/lib/knowledge/embeddings', () => ({ createEmbeddingProvider: () => null }))

import { ASK_DEADLINE_MS, ASK_HARD_LIMIT_MS, handleKnowledgeAsk } from './askEndpoint'

const auth = () => ({ userId: 'user-1', reserveDb: {}, client: 'companion' as const, request: new Request('http://localhost/api/companion/ask', { method: 'POST' }) })

beforeEach(() => {
  vi.clearAllMocks()
  mockGate.mockResolvedValue(null)
  mockReserve.mockResolvedValue({ allowed: true, reservationId: 'res-1', idempotent: false, tier: 'max' })
})

describe('handleKnowledgeAsk time limit (API-014)', () => {
  it('TC-ASK-TIME-01: an ask that outlives the hard limit is refunded and answered with 504, before the route limit', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const stalled = { ask: vi.fn(() => new Promise<never>(() => {})) }
    const started = Date.now()
    const response = await handleKnowledgeAsk(auth(), { question: 'q' }, () => stalled, 100)
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(response.status).toBe(504)
    expect(await response.json()).toMatchObject({ code: 'ASK_TIMEOUT' })
    expect(mockRefund).toHaveBeenCalledWith('user-1', 'res-1', 'knowledge_ask_timeout')
    error.mockRestore()
  })

  it('TC-ASK-TIME-02: the model deadline sits inside the hard limit, which sits inside the 60 s route limit', async () => {
    const companion = await import('@/app/api/companion/ask/route')
    const publicRoute = await import('@/app/api/public/v1/ask/route')
    expect(ASK_DEADLINE_MS).toBeLessThan(ASK_HARD_LIMIT_MS)
    for (const route of [companion, publicRoute]) expect(ASK_HARD_LIMIT_MS + 5_000).toBeLessThanOrEqual(route.maxDuration * 1_000)
  })
})

describe('CRD-007, CRD-010 choose one billing path before asking', () => {
  it.each([
    ['other', 'answered', 200],
    ['user-1', 'answered', 200],
    ['user-1', 'no_match', 200],
    ['user-1', 'denied', 402],
  ] as const)('allowlist %s, result %s', async (owner, status, expected) => {
    vi.stubEnv('CREDITS_LIVE', 'true')
    vi.stubEnv('CREDITS_LIVE_USER_IDS', owner)
    try {
      rpc.mockImplementation(async name => {
        if (name === 'credit_quote') return { data: { max: 3 } }
        if (name === 'credit_reserve') return status === 'denied'
          ? { error: { message: 'INSUFFICIENT_CREDITS' } }
          : { data: { id: 'hold', max: 3 } }
        return { data: true }
      })
      const ask = vi.fn().mockResolvedValue({ status, response: { reply: 'ok' } })
      const result = await handleKnowledgeAsk(auth(), { question: 'q' }, () => ({ ask }))
      expect(result.status).toBe(expected)
      expect(ask).toHaveBeenCalledTimes(status === 'denied' ? 0 : 1)
      expect(mockReserve).toHaveBeenCalledTimes(owner === 'other' ? 1 : 0)
      expect(shadow).toHaveBeenCalledTimes(owner === 'other' ? 1 : 0)
      expect(mockRefund).not.toHaveBeenCalled()
      if (owner === 'other') expect(rpc).not.toHaveBeenCalled()
      else if (status !== 'denied') expect(rpc).toHaveBeenLastCalledWith('credit_finish',
        expect.objectContaining({ p_actual: status === 'answered' ? 3 : null }))
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
