import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockFrom = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: mockFrom }) }))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...a: unknown[]) => mockValidateApiKeyFromHeader(...a),
  requireScope: (...a: unknown[]) => mockRequireScope(...a),
}))

import { GET } from './route'

function mockList(result: { data: unknown[]; count: number | null; error: unknown }) {
  // range() resolves the chain; every other builder method returns the builder
  const builder: Record<string, any> = {}
  for (const m of ['select', 'eq', 'order', 'gte']) builder[m] = vi.fn(() => builder)
  builder.range = vi.fn(() => Promise.resolve(result))
  // the route reassigns query after .range(); eq() after range must still chain
  mockFrom.mockReturnValue(builder)
  return builder
}

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockReturnValue(true)
  // SEC-009: inbox reads are allowlist-only; the fixture user is on the list.
  vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'user-1')
})

describe('GET /api/public/v1/mail', () => {
  it('lists the owner inbox scoped to their user id', async () => {
    const builder = mockList({ data: [{ id: 'msg-1', subject: 'Hello' }], count: 1, error: null })
    const response = await GET(new Request('http://localhost/api/public/v1/mail', { headers: { Authorization: 'Bearer k' } }))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.messages).toHaveLength(1)
    expect(body.total).toBe(1)
    expect(builder.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })

  it('rejects a key without agent:read', async () => {
    mockRequireScope.mockReturnValue(false)
    const response = await GET(new Request('http://localhost/api/public/v1/mail', { headers: { Authorization: 'Bearer k' } }))
    expect(response.status).toBe(403)
  })

  it('SEC-009: returns 403 limited beta for a key owner who is not allowlisted', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    const response = await GET(new Request('http://localhost/api/public/v1/mail', { headers: { Authorization: 'Bearer k' } }))
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'Inbox features are in limited beta', code: 'INBOX_LIMITED_BETA' })
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('rejects an invalid key', async () => {
    mockValidateApiKeyFromHeader.mockResolvedValue(null)
    const response = await GET(new Request('http://localhost/api/public/v1/mail', { headers: { Authorization: 'Bearer nope' } }))
    expect(response.status).toBe(401)
  })
})
