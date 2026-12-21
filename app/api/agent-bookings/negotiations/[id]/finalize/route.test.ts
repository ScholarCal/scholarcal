import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockRpc = vi.fn()

// State machine guard: select('status, host_agent_id, guest_agent_id').eq(id).eq(owner).maybeSingle()
const mockNegotiationSelect = vi.fn(() => ({
  eq: vi.fn(() => ({
    eq: vi.fn(() => ({
      maybeSingle: vi.fn().mockResolvedValue({
        data: { status: 'agreed', host_agent_id: 'host-1', guest_agent_id: 'guest-1' },
        error: null,
      }),
    })),
  })),
}))

const mockFrom = vi.fn((table: string) => {
  if (table === 'agent_booking_negotiations') return { select: mockNegotiationSelect }
  return {}
})

const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom, rpc: mockRpc }
vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9' } }, error: null })
})

describe('POST /api/agent-bookings/negotiations/:id/finalize', () => {
  it('calls atomic RPC and returns success', async () => {
    mockRpc.mockResolvedValue({ data: { lock_id: 'lock-1', booking_id: 'book-1' }, error: null })

    const res = await POST(new Request('http://localhost/api/agent-bookings/negotiations/id/finalize', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidate_id: 'c8a8559a-e17b-4d9a-82b9-b75dc6eb7abf', lock_ttl_seconds: 120, require_fresh_conflict_check: false }),
    }), { params: { id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9' } })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.data.booking_id).toBe('book-1')
  })

  it('returns 409 on SLOT_CONFLICT', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'SLOT_CONFLICT: overlapping booking xyz' } })

    const res = await POST(new Request('http://localhost/api/agent-bookings/negotiations/id/finalize', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidate_id: 'c8a8559a-e17b-4d9a-82b9-b75dc6eb7abf', lock_ttl_seconds: 120, require_fresh_conflict_check: true }),
    }), { params: { id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9' } })

    expect(res.status).toBe(409)
  })

  it('returns 409 on invalid state transition', async () => {
    mockNegotiationSelect.mockReturnValueOnce({
      eq: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn().mockResolvedValue({ data: { status: 'proposed', host_agent_id: 'h', guest_agent_id: 'g' }, error: null }),
        })),
      })),
    })

    const res = await POST(new Request('http://localhost/api/agent-bookings/negotiations/id/finalize', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidate_id: 'c8a8559a-e17b-4d9a-82b9-b75dc6eb7abf', lock_ttl_seconds: 120, require_fresh_conflict_check: false }),
    }), { params: { id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9' } })

    expect(res.status).toBe(409)
    const json = await res.json()
    expect(json.code).toBe('INVALID_STATUS')
  })
})
