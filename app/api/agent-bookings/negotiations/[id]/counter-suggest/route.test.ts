import { beforeEach, describe, expect, it, vi } from 'vitest'

const suggested = [{
  start_time: '2026-09-21T14:00:00.000Z',
  end_time: '2026-09-21T14:30:00.000Z',
  timezone: 'America/New_York',
}]
const from = vi.fn((table: string) => {
  if (table === 'agent_booking_negotiations') {
    return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({
      data: {
        id: 'negotiation-1', status: 'proposed', duration_minutes: 30,
        timezone: 'America/New_York', timeframe_start: '2026-09-21T12:00:00.000Z',
        timeframe_end: '2026-09-22T22:00:00.000Z',
      }, error: null,
    }) }) }) }) }
  }
  if (table === 'user_events' || table === 'external_events') {
    return { select: () => ({ eq: () => ({ gte: () => ({ lte: async () => ({ data: [], error: null }) }) }) }) }
  }
  if (table === 'agent_booking_candidates') {
    return { select: () => ({ eq: async () => ({ data: [], error: null }) }) }
  }
  throw new Error(`Unexpected table: ${table}`)
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'owner-1' } }, error: null }) },
    from,
  }),
}))
vi.mock('@/lib/agent/counterProposal', () => ({ buildCounterProposal: () => suggested }))
vi.mock('@/lib/scheduling/schedulingPreferences', () => ({
  DEFAULT_SCHEDULING_PREFERENCES: { bufferMinutes: 0, dayStartHour: 9, dayEndHour: 17 },
  loadSchedulingPreferences: async () => ({ bufferMinutes: 0, dayStartHour: 9, dayEndHour: 17 }),
}))

import { POST } from './route'

beforeEach(() => { from.mockClear() })

describe('counter suggestions', () => {
  it('returns free slots without writing a negotiation response', async () => {
    const response = await POST(new Request('http://localhost/counter-suggest', { method: 'POST' }), {
      params: { id: 'negotiation-1' },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ code: 'SLOTS_SUGGESTED', slots: suggested })
    expect(from.mock.calls.map(([table]) => table)).toEqual([
      'agent_booking_negotiations', 'user_events', 'external_events', 'agent_booking_candidates',
    ])
  })
})

it('IOS-023 scopes platform suggestions to the pending recipient and never responds', async () => {
  const eq = vi.fn().mockReturnThis()
  const query = (data: unknown) => ({ select: vi.fn().mockReturnThis(), eq, in: vi.fn().mockReturnThis(), maybeSingle: async () => ({ data }) })
  from.mockImplementationOnce(() => query({ id: 'mine' }) as any)
    .mockImplementationOnce(() => query({ timezone: 'UTC' }) as any)
    .mockImplementationOnce(() => query({ payload: { proposedTimes: [{ start: '2027-01-01T10:00Z', end: '2027-01-01T11:00Z' }] } }) as any)
  const response = await POST(new Request('http://localhost/counter-suggest?source=platform', { method: 'POST' }), {
    params: Promise.resolve({ id: 'offer' }),
  })
  expect(response.status).toBe(200)
  expect(eq).toHaveBeenCalledWith('to_agent_id', 'mine')
  expect(eq).toHaveBeenCalledWith('status', 'pending')
  expect(from.mock.calls.map(([table]) => table)).toEqual(['agent_profiles', 'user_settings', 'agent_messages', 'user_events', 'external_events'])
})
