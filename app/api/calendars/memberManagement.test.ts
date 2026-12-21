import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Removing a member, changing a role, revoking an invitation.
 *
 * None of this existed on any client — `GET /members` was the only member
 * endpoint — so an owner who invited the wrong address had no way back.
 *
 * The decisions all live in SECURITY DEFINER functions, so what these tests
 * hold down is the contract between the route and those functions: the
 * arguments sent, and the fact that each deliberate error code keeps its
 * meaning. A P0002 flattened into a 500 would turn "you may not" into "we are
 * broken"; a 42501 flattened into a 404 would hide a real refusal.
 */

const rpc = vi.hoisted(() => vi.fn())
const getUser = vi.hoisted(() => vi.fn())

const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com' }
const OTHER = '33333333-3333-4333-8333-333333333333'
const CALENDAR_ID = '22222222-2222-4222-8222-222222222222'
const INVITATION_ID = '44444444-4444-4444-8444-444444444444'

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { getUser }, rpc }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => { throw new Error('cookie client must not be used for a bearer request') },
}))
vi.mock('@/lib/calendars/roster', () => ({ toCalendarRoster: (rows: unknown) => ({ members: rows }) }))
vi.mock('@/lib/sharedCalendars/invitationEmail', () => ({
  deliverSharedCalendarInvitationEmail: vi.fn(),
}))

import { DELETE as removeMember, PATCH as setRole } from './[id]/members/route'
import { DELETE as revokeInvitation } from './[id]/invite/route'

const params = { params: Promise.resolve({ id: CALENDAR_ID }) }

function req(url: string, init: RequestInit = {}): Request {
  return new Request(url, {
    ...init,
    headers: { authorization: 'Bearer test-token', 'content-type': 'application/json', ...(init.headers ?? {}) },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key'
  getUser.mockResolvedValue({ data: { user: USER }, error: null })
  rpc.mockResolvedValue({ data: null, error: null })
})

describe('removing a member', () => {
  it('TC-MEMBER-1: removes the named person', async () => {
    const response = await removeMember(
      req(`https://scholarcal.com/api/calendars/x/members?userId=${OTHER}`, { method: 'DELETE' }),
      params,
    )

    expect(response.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('remove_shared_calendar_member', {
      p_calendar_id: CALENDAR_ID,
      p_user_id: OTHER,
    })
  })

  it('TC-MEMBER-2: no userId means remove me, which anyone may do', async () => {
    await removeMember(req('https://scholarcal.com/api/calendars/x/members', { method: 'DELETE' }), params)

    expect(rpc).toHaveBeenCalledWith('remove_shared_calendar_member', {
      p_calendar_id: CALENDAR_ID,
      p_user_id: USER.id,
    })
  })

  it('TC-MEMBER-3: a refusal stays a refusal rather than becoming a server error', async () => {
    // 42501 is the function refusing to remove the owner. Reporting 500 would
    // read as a bug and invite a retry that can never succeed.
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'owner' } })

    const response = await removeMember(
      req(`https://scholarcal.com/api/calendars/x/members?userId=${OTHER}`, { method: 'DELETE' }),
      params,
    )

    expect(response.status).toBe(403)
  })

  it('TC-MEMBER-4: not-your-calendar is indistinguishable from no-such-calendar', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0002', message: 'Calendar not found' } })

    const response = await removeMember(
      req(`https://scholarcal.com/api/calendars/x/members?userId=${OTHER}`, { method: 'DELETE' }),
      params,
    )

    expect(response.status).toBe(404)
  })

  it('TC-MEMBER-5: a malformed user id never reaches the database', async () => {
    const response = await removeMember(
      req('https://scholarcal.com/api/calendars/x/members?userId=not-a-uuid', { method: 'DELETE' }),
      params,
    )

    expect(response.status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('changing a role', () => {
  it('TC-MEMBER-6: sends the role through to the function', async () => {
    const response = await setRole(
      req('https://scholarcal.com/api/calendars/x/members', {
        method: 'PATCH',
        body: JSON.stringify({ userId: OTHER, role: 'editor' }),
      }),
      params,
    )

    expect(response.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('set_shared_calendar_member_role', {
      p_calendar_id: CALENDAR_ID,
      p_user_id: OTHER,
      p_role: 'editor',
    })
  })

  it('TC-MEMBER-7: owner is not a grantable role', async () => {
    // Ownership is a property of the calendar. Accepting it here would let a
    // role change hand over administration of somebody else's calendar.
    const response = await setRole(
      req('https://scholarcal.com/api/calendars/x/members', {
        method: 'PATCH',
        body: JSON.stringify({ userId: OTHER, role: 'owner' }),
      }),
      params,
    )

    expect(response.status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('TC-MEMBER-8: a non-owner caller gets the outsider answer', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0002', message: 'Calendar not found' } })

    const response = await setRole(
      req('https://scholarcal.com/api/calendars/x/members', {
        method: 'PATCH',
        body: JSON.stringify({ userId: OTHER, role: 'viewer' }),
      }),
      params,
    )

    expect(response.status).toBe(404)
  })
})

describe('revoking an invitation', () => {
  it('TC-MEMBER-9: revokes the named invitation', async () => {
    const response = await revokeInvitation(
      req(`https://scholarcal.com/api/calendars/x/invite?invitationId=${INVITATION_ID}`, { method: 'DELETE' }),
      params,
    )

    expect(response.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('revoke_shared_calendar_invitation', {
      p_calendar_id: CALENDAR_ID,
      p_invitation_id: INVITATION_ID,
    })
  })

  it('TC-MEMBER-10: refuses without an invitation id rather than revoking broadly', async () => {
    const response = await revokeInvitation(
      req('https://scholarcal.com/api/calendars/x/invite', { method: 'DELETE' }),
      params,
    )

    expect(response.status).toBe(400)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('TC-MEMBER-11: consumed, already revoked and never-yours all answer 404', async () => {
    // Distinguishing them would let a revoke enumerate which invitations exist.
    rpc.mockResolvedValue({ data: null, error: { code: 'P0002', message: 'Invitation not found' } })

    const response = await revokeInvitation(
      req(`https://scholarcal.com/api/calendars/x/invite?invitationId=${INVITATION_ID}`, { method: 'DELETE' }),
      params,
    )

    expect(response.status).toBe(404)
  })
})
