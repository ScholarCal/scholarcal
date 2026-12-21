import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockSearchKnowledge = vi.fn()
const mockCreateEmbeddingProvider = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: vi.fn(), rpc: vi.fn() }),
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...args: unknown[]) => mockValidateApiKeyFromHeader(...args),
  requireScope: (...args: unknown[]) => mockRequireScope(...args),
}))
vi.mock('@/lib/knowledge/embeddings', () => ({
  createEmbeddingProvider: () => mockCreateEmbeddingProvider(),
}))
vi.mock('@/lib/knowledge/search', () => ({
  searchKnowledge: (...args: unknown[]) => mockSearchKnowledge(...args),
}))

const mockResolveFreshBillingTier = vi.fn()
vi.mock('@/lib/billing/serverEntitlements', () => ({
  resolveFreshBillingTier: (...args: unknown[]) => mockResolveFreshBillingTier(...args),
}))

import { GET } from './route'

const request = (query: string, key = 'Bearer scholarcal-api-key') =>
  new Request(`http://localhost/api/public/v1/search${query}`, { headers: { Authorization: key } })

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockReturnValue(true)
  mockCreateEmbeddingProvider.mockReturnValue(null)
  mockResolveFreshBillingTier.mockResolvedValue('max')
  mockSearchKnowledge.mockResolvedValue({
    mode: 'keyword',
    results: [{ source_type: 'note', source_id: 'note-1', title: 'Grant', snippet: 'Golden…', score: 1 }],
    index: { refreshed: 0, pending: false },
  })
})

describe('GET /api/public/v1/search (API-012)', () => {
  it('TC-KNW-API-01: searches only the key owner with parsed filters', async () => {
    const response = await GET(request('?q=Golden%20grant&types=note,email&since=2026-11-01T00:00:00Z&limit=5'))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ success: true, query: 'Golden grant', mode: 'keyword', count: 1 })
    expect(body.results[0].source_id).toBe('note-1')
    expect(mockSearchKnowledge).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      params: { query: 'Golden grant', types: ['note', 'email'], since: '2026-11-01T00:00:00Z', until: null, limit: 5 },
    }))
  })

  it('TC-KNW-API-02: rejects a missing query, unknown type, bad date range and over-limit', async () => {
    for (const query of ['', '?q=', '?q=x&types=note,tweets', '?q=x&since=2026-11-02T00:00:00Z&until=2026-11-01T00:00:00Z', '?q=x&limit=500', '?q=x&since=yesterday']) {
      const response = await GET(request(query))
      expect(response.status, query).toBe(400)
    }
    expect(mockSearchKnowledge).not.toHaveBeenCalled()
  })

  it('TC-KNW-API-03: rejects a key without agent:read (403) and an invalid key (401)', async () => {
    mockRequireScope.mockReturnValue(false)
    expect((await GET(request('?q=x'))).status).toBe(403)
    mockValidateApiKeyFromHeader.mockResolvedValue(null)
    expect((await GET(request('?q=x', 'Bearer nope'))).status).toBe(401)
    expect(mockSearchKnowledge).not.toHaveBeenCalled()
  })

  it('TC-KNW-API-04: a search failure is a 500 without internals', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockSearchKnowledge.mockRejectedValue(new Error('relation "knowledge_chunks" does not exist'))
    const response = await GET(request('?q=x'))
    expect(response.status).toBe(500)
    expect(JSON.stringify(await response.json())).not.toContain('knowledge_chunks')
    error.mockRestore()
  })
})

describe('GET /api/public/v1/search plan gate (PRC-004)', () => {
  it('TC-PRC-SRCH-01: Free, Plus and Team Plus get 403 UPGRADE_REQUIRED with a Pro checkout link and no search runs', async () => {
    for (const tier of ['free', 'pro', 'team_pro']) {
      mockResolveFreshBillingTier.mockResolvedValue(tier)
      const response = await GET(request('?q=Golden'))
      const body = await response.json()
      expect(response.status, tier).toBe(403)
      expect(body).toMatchObject({
        code: 'UPGRADE_REQUIRED',
        feature: 'knowledge_search',
        tier,
        required_plan: 'max',
        required_plan_name: 'Pro',
      })
      expect(body.upgrade_url).toContain('/pricing?checkout=max_monthly')
    }
    expect(mockResolveFreshBillingTier).toHaveBeenCalledWith('user-1')
    expect(mockSearchKnowledge).not.toHaveBeenCalled()
  })

  it('TC-PRC-SRCH-02: Pro (max), Team Pro and developer accounts can search', async () => {
    for (const tier of ['max', 'team_max', 'dev']) {
      mockResolveFreshBillingTier.mockResolvedValue(tier)
      expect((await GET(request('?q=Golden'))).status, tier).toBe(200)
    }
    expect(mockSearchKnowledge).toHaveBeenCalledTimes(3)
  })

  it('TC-PRC-SRCH-03: a billing lookup failure fails closed (503) without searching', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockResolveFreshBillingTier.mockRejectedValue(new Error('BILLING_LOOKUP_FAILED:down'))
    const response = await GET(request('?q=Golden'))
    expect(response.status).toBe(503)
    expect((await response.json()).code).toBe('BILLING_LOOKUP_FAILED')
    expect(mockSearchKnowledge).not.toHaveBeenCalled()
    error.mockRestore()
  })
})
