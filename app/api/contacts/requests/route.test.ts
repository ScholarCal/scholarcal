import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockFrom = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({ auth: { getUser: mockGetUser }, from: mockFrom }),
}))

import { GET } from './route'

function requestQuery(rows: unknown[]) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    or: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => Promise.resolve({ data: rows, error: null })),
  }
  return chain
}

describe('GET /api/contacts/requests', () => {
  beforeEach(() => vi.clearAllMocks())

  it('requires authentication', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    expect((await GET(new Request('http://localhost/api/contacts/requests'))).status).toBe(401)
  })

  it('returns a privacy-safe incoming request view', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'recipient' } }, error: null })
    const query = requestQuery([{
      id: 'request-1',
      requester_user_id: 'requester',
      recipient_user_id: 'recipient',
      requester_name: 'Ada',
      requester_email: 'ada@example.com',
      recipient_name: 'Grace',
      recipient_email: 'grace@example.com',
      status: 'pending',
      created_at: '2026-07-15T12:00:00.000Z',
      responded_at: null,
    }])
    mockFrom.mockReturnValue(query)

    const response = await GET(new Request('http://localhost/api/contacts/requests?direction=incoming'))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ requests: [expect.objectContaining({
      id: 'request-1',
      direction: 'incoming',
      peer: { name: 'Ada', email: 'ada@example.com' },
    })] })
    expect(query.eq).toHaveBeenCalledWith('recipient_user_id', 'recipient')
  })

  it('rejects invalid filters before querying relationship data', async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    const response = await GET(new Request('http://localhost/api/contacts/requests?direction=everyone'))
    expect(response.status).toBe(400)
    expect(mockFrom).not.toHaveBeenCalled()
  })
})
