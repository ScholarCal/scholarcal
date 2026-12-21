import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockAuthGetUser,
  mockDbFrom,
  mockDbMaybeSingle,
  mockGetSharedCalendarAccess,
} = vi.hoisted(() => {
  const maybeSingle = vi.fn()
  const eq = vi.fn(() => ({ maybeSingle }))
  const select = vi.fn(() => ({ eq }))
  return {
    mockAuthGetUser: vi.fn(),
    mockDbFrom: vi.fn(() => ({ select })),
    mockDbSelect: select,
    mockDbEq: eq,
    mockDbMaybeSingle: maybeSingle,
    mockGetSharedCalendarAccess: vi.fn(),
  }
})

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser: mockAuthGetUser,
    },
  })),
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: mockDbFrom,
  })),
}))

vi.mock('@/lib/sharedCalendars/access', () => ({
  getSharedCalendarAccess: mockGetSharedCalendarAccess,
}))

import { GET } from './route'

describe('GET /api/events/[id]/ical', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key'
  })

  it('requires authentication', async () => {
    mockAuthGetUser.mockResolvedValue({ data: { user: null }, error: null })

    const res = await GET(new Request('http://localhost/api/events/event-1/ical'), { params: { id: 'event-1' } })
    expect(res.status).toBe(401)
  })

  it('returns a downloadable calendar file for an owned event', async () => {
    mockAuthGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockDbMaybeSingle.mockResolvedValue({
      data: {
        id: 'event-1',
        user_id: 'user-1',
        shared_calendar_id: null,
        title: 'Weekly Sync',
        description: 'Team planning',
        location: 'Room 101',
        start_time: '2026-07-16T14:00:00.000Z',
        end_time: '2026-07-16T15:00:00.000Z',
        status: 'confirmed',
        all_day: false,
        created_at: '2026-07-15T12:00:00.000Z',
        updated_at: '2026-07-15T13:00:00.000Z',
        conference_link: 'https://meet.google.com/abc-defg-hij',
      },
      error: null,
    })

    const res = await GET(new Request('http://localhost/api/events/event-1/ical'), { params: { id: 'event-1' } })
    const body = await res.text()

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/calendar')
    expect(res.headers.get('content-disposition')).toContain('Weekly-Sync.ics')
    expect(body).toContain('BEGIN:VCALENDAR')
    expect(body).toContain('SUMMARY:Weekly Sync')
    expect(body).toContain('DESCRIPTION:Team planning')
    expect(body).toContain('LOCATION:Room 101')
    expect(body).toContain('URL:https://meet.google.com/abc-defg-hij')
  })

  it('denies access to shared events without membership', async () => {
    mockAuthGetUser.mockResolvedValue({ data: { user: { id: 'user-2' } }, error: null })
    mockDbMaybeSingle.mockResolvedValue({
      data: {
        id: 'event-2',
        user_id: 'user-1',
        shared_calendar_id: 'shared-1',
        title: 'Shared Event',
        description: null,
        location: null,
        start_time: '2026-07-16T14:00:00.000Z',
        end_time: '2026-07-16T15:00:00.000Z',
        status: 'confirmed',
        all_day: false,
        created_at: null,
        updated_at: null,
        conference_link: null,
      },
      error: null,
    })
    mockGetSharedCalendarAccess.mockResolvedValue(null)

    const res = await GET(new Request('http://localhost/api/events/event-2/ical'), { params: { id: 'event-2' } })
    expect(res.status).toBe(403)
  })
})
