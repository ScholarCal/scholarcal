import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The calendar routes have to answer a bearer token.
 *
 * Everything under /api/calendars/[id] built a cookie-only client, so the app —
 * which sends `Authorization: Bearer …` and no cookies — got 401 from every one
 * of them. Nothing noticed because no mobile screen called them yet; the
 * sharing UI is the first caller.
 *
 * These tests drive the bearer branch of `authenticateRequest` and assert the
 * routes get as far as their own logic. The cookie branch stays covered by
 * sharedCalendarStability.test.ts, which mocks `@/lib/supabase/server` — the
 * client `authenticateRequest` falls back to — so both paths are held down.
 */

const rpc = vi.hoisted(() => vi.fn())
const from = vi.hoisted(() => vi.fn())
const getUser = vi.hoisted(() => vi.fn())
const cookieClient = vi.hoisted(() => vi.fn())

const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com' }

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser }, rpc, from }),
}))

// If a route ever reaches for cookies while holding a bearer token, this throws
// rather than quietly succeeding on an ambient session.
vi.mock('@/lib/supabase/server', () => ({
  createClient: cookieClient,
}))

vi.mock('@/lib/calendars/roster', () => ({
  toCalendarRoster: (rows: unknown) => ({ members: rows }),
}))

import { GET as getMembers } from './[id]/members/route'

const CALENDAR_ID = '22222222-2222-4222-8222-222222222222'
const params = { params: Promise.resolve({ id: CALENDAR_ID }) }

function bearerRequest(): Request {
  return new Request('https://scholarcal.com/api/calendars/x/members', {
    headers: { authorization: 'Bearer test-access-token' },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
  getUser.mockResolvedValue({ data: { user: USER }, error: null })
  cookieClient.mockImplementation(() => {
    throw new Error('cookie client must not be used when a bearer token is present')
  })
})

describe('calendar routes under a bearer token', () => {
  it('TC-CALAUTH-1: the roster answers a bearer token instead of 401', async () => {
    rpc.mockResolvedValue({ data: [{ user_id: USER.id, role: 'owner' }], error: null })

    const response = await getMembers(bearerRequest(), params)

    expect(response.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('get_shared_calendar_members', {
      p_calendar_id: CALENDAR_ID,
    })
  })

  it('TC-CALAUTH-2: a bearer token never falls back to an ambient cookie session', async () => {
    // The cookie mock throws, so reaching it fails the test rather than
    // silently authenticating as whoever the browser happened to be.
    getUser.mockResolvedValue({ data: { user: USER }, error: null })
    rpc.mockResolvedValue({ data: [], error: null })

    await getMembers(bearerRequest(), params)

    expect(cookieClient).not.toHaveBeenCalled()
  })

  it('TC-CALAUTH-3: an invalid token is refused, not passed through', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { message: 'bad jwt' } })

    const response = await getMembers(bearerRequest(), params)

    expect(response.status).toBe(401)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('TC-CALAUTH-4: the roster still hides whether a calendar exists', async () => {
    // P0002 covers both "no such calendar" and "not a member" and must stay a
    // 404 either way, or the endpoint becomes a probe for calendar ids.
    rpc.mockResolvedValue({ data: null, error: { code: 'P0002', message: 'not found' } })

    const response = await getMembers(bearerRequest(), params)

    expect(response.status).toBe(404)
  })
})
