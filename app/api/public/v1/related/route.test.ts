import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockFindRelated = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: vi.fn(), rpc: vi.fn() }),
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...args: unknown[]) => mockValidateApiKeyFromHeader(...args),
  requireScope: (...args: unknown[]) => mockRequireScope(...args),
}))
vi.mock('@/lib/knowledge/embeddings', () => ({
  createEmbeddingProvider: () => null,
}))
vi.mock('@/lib/knowledge/search', () => ({
  findRelated: (...args: unknown[]) => mockFindRelated(...args),
}))

const mockResolveFreshBillingTier = vi.fn()
vi.mock('@/lib/billing/serverEntitlements', () => ({
  resolveFreshBillingTier: (...args: unknown[]) => mockResolveFreshBillingTier(...args),
}))

import { GET } from './route'

const MEETING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const request = (query: string, key = 'Bearer scholarcal-api-key') =>
  new Request(`http://localhost/api/public/v1/related${query}`, { headers: { Authorization: key } })

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockReturnValue(true)
  mockResolveFreshBillingTier.mockResolvedValue('max')
  mockFindRelated.mockResolvedValue({
    anchor: { source_type: 'meeting_summary', source_id: MEETING, title: 'Budget sync', occurred_at: null },
    related: [{ source_type: 'calendar_event', source_id: 'event-1', reasons: ['same_time'], score: 0.85 }],
    index: { refreshed: 0, pending: false },
  })
})

describe('GET /api/public/v1/related (API-013)', () => {
  it('TC-KNW-API-05: finds related items for the key owner only', async () => {
    const response = await GET(request(`?source_type=meeting_summary&source_id=${MEETING}&types=calendar_event,note&limit=3`))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body).toMatchObject({ success: true, count: 1, anchor: { source_id: MEETING } })
    expect(body.related[0].reasons).toEqual(['same_time'])
    expect(mockFindRelated).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1', sourceType: 'meeting_summary', sourceId: MEETING, types: ['calendar_event', 'note'], limit: 3,
    }))
  })

  it('TC-KNW-API-06: a source outside the owner index is 404 NOT_INDEXED', async () => {
    mockFindRelated.mockResolvedValue(null)
    const response = await GET(request(`?source_type=note&source_id=${MEETING}`))
    expect(response.status).toBe(404)
    expect((await response.json()).code).toBe('NOT_INDEXED')
  })

  it('TC-KNW-API-07: validates source_type/source_id and enforces scope and key', async () => {
    expect((await GET(request('?source_type=tweet&source_id=x'))).status).toBe(400)
    expect((await GET(request('?source_type=note'))).status).toBe(400)
    mockRequireScope.mockReturnValue(false)
    expect((await GET(request(`?source_type=note&source_id=${MEETING}`))).status).toBe(403)
    mockValidateApiKeyFromHeader.mockResolvedValue(null)
    expect((await GET(request(`?source_type=note&source_id=${MEETING}`, 'Bearer nope'))).status).toBe(401)
    expect(mockFindRelated).not.toHaveBeenCalled()
  })
})

describe('GET /api/public/v1/related plan gate (PRC-004)', () => {
  it('TC-PRC-SRCH-04: lower tiers get 403 UPGRADE_REQUIRED; Pro tiers get results', async () => {
    const query = `?source_type=meeting_summary&source_id=${MEETING}`
    mockResolveFreshBillingTier.mockResolvedValue('pro')
    const denied = await GET(request(query))
    expect(denied.status).toBe(403)
    expect(await denied.json()).toMatchObject({ code: 'UPGRADE_REQUIRED', feature: 'knowledge_search', required_plan_name: 'Pro' })
    expect(mockFindRelated).not.toHaveBeenCalled()

    mockResolveFreshBillingTier.mockResolvedValue('team_max')
    expect((await GET(request(query))).status).toBe(200)
    expect(mockFindRelated).toHaveBeenCalledTimes(1)
  })
})
