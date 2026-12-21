import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockInsert = vi.fn()
const mockFrom = vi.fn((table: string) => {
  if (table !== 'agent_booking_negotiations') throw new Error(`unexpected table ${table}`)
  return {
    insert: mockInsert,
  }
})
const mockSupabase = { auth: { getUser: mockGetUser }, from: mockFrom }

vi.mock('@/lib/supabase/server', () => ({ createClient: () => Promise.resolve(mockSupabase) }))

import { POST } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: '9ff7eebb-ca64-44ef-927f-fcb8efd26bf9' } }, error: null })
  mockInsert.mockReturnValue({ select: () => ({ single: () => Promise.resolve({ data: { id: 'neg-1' }, error: null }) }) })
})

describe('POST /api/agent-bookings/negotiations', () => {
  it('requires auth', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null }, error: null })
    const res = await POST(new Request('http://localhost/api/agent-bookings/negotiations', { method: 'POST', body: '{}' }))
    expect(res.status).toBe(401)
  })

  it('creates negotiation on valid payload', async () => {
    const res = await POST(new Request('http://localhost/api/agent-bookings/negotiations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host_agent_id: 'agent-host',
        guest_agent: { agent_id: 'agent-guest', endpoint: 'https://guest.example.com' },
        title: 'Planning sync',
        duration_minutes: 30,
        timeframe_start: '2026-03-03T13:00:00.000Z',
        timeframe_end: '2026-03-03T18:00:00.000Z',
        timezone: 'America/New_York',
        idempotency_key: 'neg-12345678',
      }),
    }))
    expect(res.status).toBe(200)
  })
})
