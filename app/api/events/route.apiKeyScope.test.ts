import { beforeEach, describe, expect, it, vi } from 'vitest'

const authenticateRequest = vi.hoisted(() => vi.fn())
const listAccessibleSharedCalendars = vi.hoisted(() => vi.fn())
const orFilters: string[] = []

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest }))
vi.mock('@/lib/sharedCalendars/access', () => ({
  listAccessibleSharedCalendars,
  canWriteToSharedCalendar: vi.fn(),
  getAccessibleEventForUser: vi.fn(),
}))

function eventsClient(rows: unknown[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const chain: any = {
    select: vi.fn(() => chain),
    neq: vi.fn(() => chain),
    order: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    or: vi.fn((filter: string) => {
      orFilters.push(filter)
      return chain
    }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return { from: vi.fn(() => chain) }
}

import { GET } from './route'

beforeEach(() => {
  vi.clearAllMocks()
  orFilters.length = 0
  listAccessibleSharedCalendars.mockResolvedValue([{ id: 'cal-business', name: 'Business', role: 'owner' }])
})

describe('GET /api/events owner scoping (API-001)', () => {
  it('scopes an API-key read (service-role client, no RLS) to the owner and their shared calendars', async () => {
    authenticateRequest.mockResolvedValue({
      supabase: eventsClient([]),
      user: { id: 'user-1' },
      authMode: 'api_key',
      scopes: ['agent:read'],
    })
    const res = await GET(new Request('https://scholarcal.com/api/events?startDate=2026-07-01&endDate=2026-07-08', {
      headers: { Authorization: 'Bearer sc-test' },
    }))
    expect(res.status).toBe(200)
    expect(orFilters).toEqual(['and(user_id.eq.user-1,shared_calendar_id.is.null),shared_calendar_id.in.(cal-business)'])
  })

  it('leaves cookie-session reads to RLS (no extra filter)', async () => {
    authenticateRequest.mockResolvedValue({
      supabase: eventsClient([]),
      user: { id: 'user-1' },
      authMode: 'cookie',
      scopes: ['*'],
    })
    const res = await GET(new Request('https://scholarcal.com/api/events'))
    expect(res.status).toBe(200)
    expect(orFilters).toEqual([])
  })
})
