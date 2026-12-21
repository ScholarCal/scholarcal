import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockInsert = vi.fn()

// State machine guard: select('status').eq(id).eq(owner).maybeSingle() → { status: 'proposed' }
const mockNegotiationSelect = vi.fn(() => ({
  eq: vi.fn(() => ({
    eq: vi.fn(() => ({
      maybeSingle: vi.fn().mockResolvedValue({ data: { status: 'proposed' }, error: null }),
    })),
  })),
}))

const mockFrom = vi.fn((table: string) => {
  if (table === 'agent_booking_candidates' || table === 'agent_booking_messages') {
    return { insert: mockInsert }
  }
  if (table === 'agent_booking_negotiations') {
    return {
      select: mockNegotiationSelect,
      update: vi.fn(() => ({ eq: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ data: null, error: null })) })) })),
    }
  }
  throw new Error(`unexpected table ${table}`)
})
const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom }

vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9' } }, error: null })
  mockInsert.mockResolvedValue({ data: null, error: null })
})

describe('POST /api/agent-bookings/negotiations/:id/propose', () => {
  it('accepts slot proposals', async () => {
    const res = await POST(
      new Request('http://localhost/api/agent-bookings/negotiations/neg-1/propose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ by_agent_id: 'agent-host', slots: [{ start_time: '2026-03-03T15:00:00.000Z', end_time: '2026-03-03T15:30:00.000Z', timezone: 'America/New_York' }] }),
      }),
      { params: { id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9' } }
    )
    expect(res.status).toBe(200)
  })
})
