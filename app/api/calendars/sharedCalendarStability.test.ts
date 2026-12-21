import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const getUser = vi.hoisted(() => vi.fn())
const rpc = vi.hoisted(() => vi.fn())
const from = vi.hoisted(() => vi.fn())
const deliverSharedCalendarInvitationEmail = vi.hoisted(() => vi.fn())

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser }, rpc, from }),
}))
vi.mock('@/lib/sharedCalendars/invitationEmail', () => ({ deliverSharedCalendarInvitationEmail }))

import { POST as createCalendar } from './route'
import { POST as createInvitation } from './[id]/invite/route'
import { POST as acceptInvitation } from './[id]/join/route'
import { GET as invitationInfo } from './[id]/info/route'

const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'alice@example.com' }

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: USER }, error: null })
  deliverSharedCalendarInvitationEmail.mockResolvedValue({ status: 'sent', provider: 'google' })
})

describe('shared calendar stability contract', () => {
  it('creates calendar and owner membership through one atomic RPC', async () => {
    rpc.mockResolvedValue({
      data: {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Alice + Bob',
        calendar_type: 'collaborative',
        default_member_visibility: false,
      },
      error: null,
    })

    const response = await createCalendar(new Request('https://scholarcal.com/api/calendars', {
      method: 'POST',
      body: JSON.stringify({ name: 'Alice + Bob' }),
    }))

    expect(response.status).toBe(201)
    expect(rpc).toHaveBeenCalledWith('create_shared_calendar', expect.objectContaining({
      p_name: 'Alice + Bob',
      p_calendar_type: 'collaborative',
    }))
    expect(from).not.toHaveBeenCalled()
  })

  it('returns a stable create failure instead of silently leaving a partial calendar', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'function missing' } })
    const response = await createCalendar(new Request('https://scholarcal.com/api/calendars', {
      method: 'POST',
      body: JSON.stringify({ name: 'Anniversary' }),
    }))
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ code: 'SHARED_CALENDAR_CREATE_FAILED' })
  })

  it('creates a role-bound one-time invitation URL without placeholder users', async () => {
    from.mockReturnValue({
      select: () => ({
        eq: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: { name: 'Family' }, error: null }) }),
        }),
      }),
    })
    rpc.mockResolvedValue({
      data: {
        id: 'inv-1', token: 'opaque-secret', role: 'editor',
        invited_email: 'bob@example.com', expires_at: '2026-07-29T12:00:00.000Z',
      },
      error: null,
    })
    const response = await createInvitation(new Request('https://scholarcal.com/api/calendars/cal-1/invite', {
      method: 'POST',
      body: JSON.stringify({ kind: 'email', email: 'Bob@Example.com', role: 'editor' }),
    }), { params: Promise.resolve({ id: 'cal-1' }) })

    expect(response.status).toBe(201)
    expect(rpc).toHaveBeenCalledWith('create_shared_calendar_invitation', expect.objectContaining({
      p_calendar_id: 'cal-1', p_role: 'editor', p_invited_email: 'bob@example.com',
    }))
    expect(await response.json()).toMatchObject({
      invitation: { join_url: 'https://scholarcal.com/join/opaque-secret', role: 'editor' },
      delivery: { status: 'sent', provider: 'google' },
    })
    expect(deliverSharedCalendarInvitationEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'bob@example.com', role: 'editor', calendarName: 'Family',
    }))
  })

  it('stores the selected viewer role in a copied link without attempting email', async () => {
    rpc.mockResolvedValue({
      data: {
        id: 'inv-2', token: 'viewer-secret', role: 'viewer',
        invited_email: null, expires_at: '2026-07-29T12:00:00.000Z',
      },
      error: null,
    })
    const response = await createInvitation(new Request('https://scholarcal.com/api/calendars/cal-1/invite', {
      method: 'POST',
      body: JSON.stringify({ kind: 'link', role: 'viewer' }),
    }), { params: Promise.resolve({ id: 'cal-1' }) })

    expect(response.status).toBe(201)
    expect(rpc).toHaveBeenCalledWith('create_shared_calendar_invitation', expect.objectContaining({
      p_role: 'viewer', p_invited_email: null,
    }))
    expect(await response.json()).toMatchObject({
      invitation: { join_url: 'https://scholarcal.com/join/viewer-secret', role: 'viewer' },
      delivery: { status: 'not_requested' },
    })
    expect(deliverSharedCalendarInvitationEmail).not.toHaveBeenCalled()
  })

  it('accepts a token idempotently through the transactional RPC', async () => {
    rpc.mockResolvedValue({
      data: { membership: { calendar_id: 'cal-1', user_id: USER.id, role: 'viewer' }, idempotent: true },
      error: null,
    })
    const response = await acceptInvitation(new Request('https://scholarcal.com/api/calendars/token/join', {
      method: 'POST',
    }), { params: Promise.resolve({ id: 'one-time-token' }) })
    expect(response.status).toBe(200)
    expect(rpc).toHaveBeenCalledWith('accept_shared_calendar_invitation', { p_token: 'one-time-token' })
    expect(await response.json()).toMatchObject({ success: true, idempotent: true })
  })

  it('previews only invitation-safe calendar metadata', async () => {
    rpc.mockResolvedValue({
      data: {
        calendar_id: 'cal-1', calendar_name: 'Family', calendar_color: '#123456',
        owner_name: 'Alice', role: 'viewer', expires_at: '2026-07-29T12:00:00.000Z', accepted: false,
      },
      error: null,
    })
    const response = await invitationInfo(new Request('https://scholarcal.com/api/calendars/token/info'), {
      params: Promise.resolve({ id: 'one-time-token' }),
    })
    expect(await response.json()).toEqual({
      id: 'cal-1', name: 'Family', color: '#123456', owner_name: 'Alice', role: 'viewer',
      expires_at: '2026-07-29T12:00:00.000Z', accepted: false,
    })
  })

  it('migration defines every field the production route writes and consumes tokens once', () => {
    const sql = readFileSync(resolve(
      process.cwd(),
      'supabase/migrations_archive/20260722100000_stabilize_shared_calendars_and_private_lookup.sql',
    ), 'utf8')
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS calendar_type')
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS default_member_visibility')
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS can_view_owner_calendar')
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.create_shared_calendar(')
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.accept_shared_calendar_invitation')
    expect(sql).toContain('FOR UPDATE')
    expect(sql).toContain('consumed_at = now()')
    expect(sql).toContain("WHEN public.shared_calendar_members.role = 'owner' THEN 'owner'")
    expect(sql).toContain('ELSE EXCLUDED.role')
    expect(sql).not.toContain("00000000-0000-0000-0000-000000000000")
  })
})
