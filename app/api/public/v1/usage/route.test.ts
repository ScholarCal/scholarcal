import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockBuildUsageReport = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: vi.fn(), rpc: vi.fn() }),
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...args: unknown[]) => mockValidateApiKeyFromHeader(...args),
  requireScope: (...args: unknown[]) => mockRequireScope(...args),
}))
vi.mock('@/lib/billing/usageReport', () => ({
  buildUsageReport: (...args: unknown[]) => mockBuildUsageReport(...args),
}))

import { GET } from './route'

const request = (key = 'Bearer sc-test-key') =>
  new Request('https://scholarcal.com/api/public/v1/usage', { headers: { Authorization: key } })

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockReturnValue(true)
  mockBuildUsageReport.mockResolvedValue({ success: true, tier: { key: 'pro', name: 'Plus', plan: 'pro' }, allowances: [] })
})

describe('GET /api/public/v1/usage (PRC-006)', () => {
  it('TC-PRC-USE-06: returns the key owner report with agent:read', async () => {
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true, tier: { key: 'pro', name: 'Plus' } })
    expect(mockRequireScope).toHaveBeenCalledWith(['agent:read'], 'agent:read')
    expect(mockBuildUsageReport).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-1', origin: 'https://scholarcal.com' }))
  })

  it('TC-PRC-USE-07: 401 for an invalid key, 403 without agent:read', async () => {
    mockRequireScope.mockReturnValue(false)
    expect((await GET(request())).status).toBe(403)
    mockValidateApiKeyFromHeader.mockResolvedValue(null)
    expect((await GET(request('Bearer nope'))).status).toBe(401)
    expect(mockBuildUsageReport).not.toHaveBeenCalled()
  })

  it('TC-PRC-USE-08: billing lookup failure is 503, other failures 500 without internals', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockBuildUsageReport.mockRejectedValue(new Error('BILLING_LOOKUP_FAILED:rpc down'))
    const billing = await GET(request())
    expect(billing.status).toBe(503)
    expect((await billing.json()).code).toBe('BILLING_LOOKUP_FAILED')

    mockBuildUsageReport.mockRejectedValue(new Error('USAGE_LOOKUP_FAILED:relation feature_weekly_usage'))
    const failed = await GET(request())
    expect(failed.status).toBe(500)
    expect(JSON.stringify(await failed.json())).not.toContain('feature_weekly_usage')
    error.mockRestore()
  })
})
