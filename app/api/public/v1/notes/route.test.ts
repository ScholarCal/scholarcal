import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockValidateApiKeyFromHeader = vi.fn()
const mockRequireScope = vi.fn()
const mockListCanonicalNotes = vi.fn()

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: vi.fn() }),
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: (...args: unknown[]) => mockValidateApiKeyFromHeader(...args),
  requireScope: (...args: unknown[]) => mockRequireScope(...args),
}))
vi.mock('@/lib/notes/service', async () => {
  const actual = await vi.importActual<typeof import('@/lib/notes/service')>('@/lib/notes/service')
  return {
    ...actual,
    listCanonicalNotes: (...args: unknown[]) => mockListCanonicalNotes(...args),
  }
})

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockValidateApiKeyFromHeader.mockResolvedValue({ userId: 'user-1', scopes: ['agent:read'] })
  mockRequireScope.mockReturnValue(true)
})

describe('GET /api/public/v1/notes', () => {
  it('lists the key owner notes', async () => {
    mockListCanonicalNotes.mockResolvedValue({
      notes: [{ id: 'note-1', title: 'CEN homework', archived_at: null }],
      count: 1,
      page: 1,
      limit: 50,
    })
    const response = await GET(new Request('http://localhost/api/public/v1/notes', {
      headers: { Authorization: 'Bearer scholarcal-api-key' },
    }))
    const body = await response.json()
    expect(response.status).toBe(200)
    expect(body.notes[0].id).toBe('note-1')
    expect(body.notes[0].archived).toBe(false)
    expect(mockListCanonicalNotes).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'user-1' }),
    )
  })

  it('rejects an invalid query param', async () => {
    const response = await GET(new Request('http://localhost/api/public/v1/notes?limit=0', {
      headers: { Authorization: 'Bearer scholarcal-api-key' },
    }))
    expect(response.status).toBe(400)
    expect(mockListCanonicalNotes).not.toHaveBeenCalled()
  })

  it('rejects a key without agent:read', async () => {
    mockRequireScope.mockReturnValue(false)
    const response = await GET(new Request('http://localhost/api/public/v1/notes', {
      headers: { Authorization: 'Bearer scholarcal-api-key' },
    }))
    expect(response.status).toBe(403)
  })

  it('rejects an invalid key', async () => {
    mockValidateApiKeyFromHeader.mockResolvedValue(null)
    const response = await GET(new Request('http://localhost/api/public/v1/notes', {
      headers: { Authorization: 'Bearer nope' },
    }))
    expect(response.status).toBe(401)
  })
})
