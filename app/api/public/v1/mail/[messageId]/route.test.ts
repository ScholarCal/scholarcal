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

const VALID_ID = '33333333-3333-3333-3333-333333333333'
const params = () => ({ params: Promise.resolve({ messageId: VALID_ID }) })
const req = () => new Request(`http://localhost/api/public/v1/mail/${VALID_ID}`, { headers: { Authorization: 'Bearer k' } })

function mockResult(result: { data: unknown; error: unknown }) {
  mockFrom.mockReturnValue({
    select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve(result) }) }) }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockReturnValue(true)
  // SEC-009: inbox reads are allowlist-only; the fixture user is on the list.
  vi.stubEnv('GMAIL_INBOX_ALLOWLIST', 'user-1')
})

describe('GET /api/public/v1/mail/[messageId]', () => {
  it('returns the message', async () => {
    mockResult({ data: { id: VALID_ID, subject: 'Hello' }, error: null })
    const response = await GET(req(), params())
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.message.id).toBe(VALID_ID)
  })

  it('returns 404 when not the owner\'s message', async () => {
    mockResult({ data: null, error: null })
    const response = await GET(req(), params())
    expect(response.status).toBe(404)
  })

  it('rejects an invalid message id', async () => {
    const response = await GET(
      new Request('http://localhost/api/public/v1/mail/not-a-uuid', { headers: { Authorization: 'Bearer k' } }),
      { params: Promise.resolve({ messageId: 'not-a-uuid' }) },
    )
    expect(response.status).toBe(400)
  })

  it('SEC-009: returns 403 limited beta for a key owner who is not allowlisted', async () => {
    vi.stubEnv('GMAIL_INBOX_ALLOWLIST', '')
    const response = await GET(req(), params())
    expect(response.status).toBe(403)
    expect((await response.json()).error).toBe('Inbox features are in limited beta')
    expect(mockFrom).not.toHaveBeenCalled()
  })

  it('rejects a key without agent:read', async () => {
    mockRequireScope.mockReturnValue(false)
    const response = await GET(req(), params())
    expect(response.status).toBe(403)
  })
})
