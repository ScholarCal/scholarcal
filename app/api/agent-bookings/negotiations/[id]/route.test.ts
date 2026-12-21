import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockMaybeSingle = vi.fn()
const mockEq2 = vi.fn(() => ({ maybeSingle: mockMaybeSingle }))
const mockEq1 = vi.fn(() => ({ eq: mockEq2 }))
const mockSelect = vi.fn(() => ({ eq: mockEq1 }))

const mockFrom = vi.fn((table: string) => {
  if (table === 'agent_booking_negotiations') return { select: mockSelect }
  if (table === 'agent_booking_candidates') return { select: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ data: [], error: null })) })) }
  if (table === 'agent_booking_messages') return { select: vi.fn(() => ({ eq: vi.fn(() => ({ order: vi.fn(() => Promise.resolve({ data: [], error: null })) })) })) }
  throw new Error(`unexpected table ${table}`)
})

const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom }
vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))
const mockBearerGetUser = vi.fn()
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser: mockBearerGetUser }, from: mockFrom }),
}))

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
  mockMaybeSingle.mockResolvedValue({ data: { id: 'n1', owner_user_id: 'u1', status: 'proposed' }, error: null })
})

describe('GET /api/agent-bookings/negotiations/:id', () => {
  it('returns negotiation detail for owner', async () => {
    const res = await GET(new Request('http://localhost/api/agent-bookings/negotiations/n1'), { params: { id: 'n1' } })
    expect(res.status).toBe(200)
  })

  it('TC-NEG-BEARER-1: answers the phone, which sends a bearer token and no cookies', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://example.supabase.co'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'anon'
    mockBearerGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
    const res = await GET(new Request('http://localhost/api/agent-bookings/negotiations/n1', {
      headers: { authorization: 'Bearer user-access-token' },
    }), { params: Promise.resolve({ id: 'n1' }) })
    expect(res.status).toBe(200)
    expect(mockGetUser).not.toHaveBeenCalled()
    expect(mockEq1).toHaveBeenCalledWith('id', 'n1')
  })

  it('refuses an API key, which would bypass RLS on the candidate reads', async () => {
    const res = await GET(new Request('http://localhost/api/agent-bookings/negotiations/n1', {
      headers: { authorization: 'Bearer sc-live-key' },
    }), { params: { id: 'n1' } })
    expect(res.status).toBe(401)
  })
})
