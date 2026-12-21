import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockFrom = vi.fn()
const mockSupabase = { from: mockFrom }

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => mockSupabase,
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...args: unknown[]) => mockValidateApiKeyFromHeader(...args),
  requireScope: (...args: unknown[]) => mockRequireScope(...args),
}))

import { GET, POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({
    userId: 'user-1',
    scopes: ['agent:write'],
  })
  mockRequireScope.mockReturnValue(true)
})

describe('GET /api/public/v1/meetings', () => {
  function mockList(result: { data: unknown[]; count: number | null; error: unknown }) {
    const range = vi.fn().mockResolvedValue(result)
    const builder: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'order', 'in']) {
      builder[m] = vi.fn(() => builder)
    }
    builder.range = range
    mockFrom.mockReturnValue(builder)
    return { builder, range }
  }

  it('returns the owner meetings scoped to their user id', async () => {
    const { builder, range } = mockList({
      data: [{ id: 'meeting-1', title: 'Research sync', status: 'completed' }],
      count: 1,
      error: null,
    })
    const response = await GET(new Request('http://localhost/api/public/v1/meetings', {
      headers: { Authorization: 'Bearer scholarcal-api-key' },
    }))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.success).toBe(true)
    expect(body.data).toHaveLength(1)
    expect((builder.eq as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith('user_id', 'user-1')
    expect(range).toHaveBeenCalled()
  })

  it('rejects a key without agent:read', async () => {
    mockRequireScope.mockReturnValue(false)
    const response = await GET(new Request('http://localhost/api/public/v1/meetings', {
      headers: { Authorization: 'Bearer scholarcal-api-key' },
    }))
    expect(response.status).toBe(403)
  })

  it('rejects an invalid key', async () => {
    mockValidateApiKeyFromHeader.mockResolvedValue(null)
    const response = await GET(new Request('http://localhost/api/public/v1/meetings', {
      headers: { Authorization: 'Bearer nope' },
    }))
    expect(response.status).toBe(401)
  })
})

describe('POST /api/public/v1/meetings', () => {
  it('creates a non-recording scheduled placeholder without supplying a quota reservation', async () => {
    const single = vi.fn().mockResolvedValue({
      data: {
        id: 'meeting-1',
        title: 'Research sync',
        status: 'scheduled',
        started_at: '2026-07-15T12:00:00.000Z',
      },
      error: null,
    })
    const select = vi.fn(() => ({ single }))
    const insert = vi.fn(() => ({ select }))
    mockFrom.mockReturnValue({ insert })

    const response = await POST(new Request('http://localhost/api/public/v1/meetings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer scholarcal-api-key',
      },
      body: JSON.stringify({ title: 'Research sync' }),
    }))

    expect(response.status).toBe(201)
    expect(insert).toHaveBeenCalledWith({
      user_id: 'user-1',
      title: 'Research sync',
      source: 'api',
      status: 'scheduled',
      participants: [],
    })
    expect(insert.mock.calls[0]?.[0]).not.toHaveProperty('usage_reservation_id')
  })
})
