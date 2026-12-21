import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockUpdate = vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ data: null, error: null })) }))
const mockInsert = vi.fn().mockResolvedValue({ data: null, error: null })

const mockNegotiationSelect = vi.fn(() => ({
  eq: vi.fn(() => ({
    eq: vi.fn(() => ({
      maybeSingle: vi.fn().mockResolvedValue({ data: { status: 'proposed' }, error: null }),
    })),
  })),
}))

const mockFrom = vi.fn((table: string) => {
  if (table === 'agent_booking_candidates') return { update: mockUpdate }
  if (table === 'agent_booking_negotiations') return { select: mockNegotiationSelect, update: mockUpdate }
  if (table === 'agent_booking_messages') return { insert: mockInsert }
  throw new Error(`unexpected table ${table}`)
})

const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom }
vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
})

describe('POST /api/agent-bookings/negotiations/:id/accept', () => {
  it('marks candidate accepted and negotiation agreed', async () => {
    const res = await POST(new Request('http://localhost', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ by_agent_id: 'agent-host', candidate_id: 'c8a8559a-e17b-4d9a-82b9-b75dc6eb7abf' }),
    }), { params: { id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9' } })

    expect(res.status).toBe(200)
  })
})
