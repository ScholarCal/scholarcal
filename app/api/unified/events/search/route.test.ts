import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthenticateRequest = vi.fn()

vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: (...args: unknown[]) => mockAuthenticateRequest(...args),
}))

import { GET } from './route'

function request(query: string) {
  return new Request(`https://scholarcal.com/api/unified/events/search?q=${encodeURIComponent(query)}`)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('GET /api/unified/events/search', () => {
  it('requires authentication', async () => {
    mockAuthenticateRequest.mockResolvedValue(null)
    const response = await GET(request('lunch'))
    expect(response.status).toBe(401)
  })

  it('returns no events without querying the database for a one-character query', async () => {
    const from = vi.fn()
    mockAuthenticateRequest.mockResolvedValue({ supabase: { from }, user: { id: 'user-1' } })

    const response = await GET(request('a'))
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(json).toEqual({ events: [] })
    expect(from).not.toHaveBeenCalled()
  })

  it('scopes the search to the caller and matches by title', async () => {
    const events = [{ id: 'e1', title: 'Lunch with Joseph', location: null, start_time: '2026-10-01T17:00:00.000Z', end_time: '2026-10-01T18:00:00.000Z', all_day: false, status: 'confirmed' }]
    const limit = vi.fn(() => Promise.resolve({ data: events, error: null }))
    const order = vi.fn(() => ({ limit }))
    const ilike = vi.fn(() => ({ order }))
    const inFilter = vi.fn(() => ({ ilike }))
    const eq = vi.fn(() => ({ in: inFilter }))
    const select = vi.fn(() => ({ eq }))
    const from = vi.fn(() => ({ select }))
    mockAuthenticateRequest.mockResolvedValue({ supabase: { from }, user: { id: 'user-1' } })

    const response = await GET(request('lunch'))
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(json).toEqual({ events })
    expect(from).toHaveBeenCalledWith('user_events')
    expect(eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(ilike).toHaveBeenCalledWith('title', '%lunch%')
    expect(limit).toHaveBeenCalledWith(25)
  })

  it('escapes LIKE wildcards in the query so they are matched literally', async () => {
    const limit = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const order = vi.fn(() => ({ limit }))
    const ilike = vi.fn(() => ({ order }))
    const inFilter = vi.fn(() => ({ ilike }))
    const eq = vi.fn(() => ({ in: inFilter }))
    const select = vi.fn(() => ({ eq }))
    const from = vi.fn(() => ({ select }))
    mockAuthenticateRequest.mockResolvedValue({ supabase: { from }, user: { id: 'user-1' } })

    await GET(request('50%_off'))

    expect(ilike).toHaveBeenCalledWith('title', '%50\\%\\_off%')
  })

  it('surfaces a database error as a 500', async () => {
    const limit = vi.fn(() => Promise.resolve({ data: null, error: { message: 'boom' } }))
    const order = vi.fn(() => ({ limit }))
    const ilike = vi.fn(() => ({ order }))
    const inFilter = vi.fn(() => ({ ilike }))
    const eq = vi.fn(() => ({ in: inFilter }))
    const select = vi.fn(() => ({ eq }))
    const from = vi.fn(() => ({ select }))
    mockAuthenticateRequest.mockResolvedValue({ supabase: { from }, user: { id: 'user-1' } })

    const response = await GET(request('lunch'))
    expect(response.status).toBe(500)
  })
})
