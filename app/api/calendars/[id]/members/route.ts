import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { toCalendarRoster } from '@/lib/calendars/roster'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const roleChangeSchema = z.object({
  userId: z.string().uuid(),
  // Ownership is a property of the calendar, not a role somebody can be given.
  role: z.enum(['editor', 'viewer']),
})

/**
 * PROTECTED SURFACE — the roster names real people, so authorization happens in
 * the database, not here.
 * Invariant: only a member of the calendar receives any roster at all; a
 * non-member is refused with the same error as a nonexistent calendar so the
 * endpoint cannot be used to probe which calendar ids exist. Pending invitations
 * are owner-only.
 * Governing requirements: SHR-003..005 (docs/spec/agents-contacts.md)
 * Regression tests: app/api/calendars/members.roster.test.ts
 * If behavior must change: follow docs/spec/MASTER_SPEC.md §11.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: calendarId } = await params
  // Bearer first, cookies as fallback: the phone sends a token and no cookies,
  // so a cookie-only client refused it. The client is still authenticated *as
  // the caller*, so the RPC below keeps deciding who may see the roster.
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data, error } = await (supabase as any).rpc('get_shared_calendar_members', {
    p_calendar_id: calendarId,
  })
  if (error) {
    // P0002 is deliberately returned for both "no such calendar" and "not a
    // member", and is surfaced unchanged so the two stay indistinguishable.
    const status = error.code === 'P0002' ? 404 : error.code === '28000' ? 401 : 500
    return NextResponse.json(
      { error: error.message, code: 'SHARED_CALENDAR_ROSTER_FAILED' },
      { status },
    )
  }

  return NextResponse.json(toCalendarRoster(data, user.id))
}

/** Maps the RPCs' deliberate error codes onto HTTP without inventing detail. */
function statusForRpcError(code: string | undefined): number {
  if (code === 'P0002') return 404
  if (code === '42501') return 403
  if (code === '22023') return 400
  if (code === '28000') return 401
  return 500
}

/**
 * PATCH — change what a member may do.
 *
 * PROTECTED SURFACE — this grants and withdraws write access to other people's
 * events. Authorization lives in `set_shared_calendar_member_role`, not here:
 * only the owner may call it, the owner's own role cannot be changed, and a
 * non-owner receives the same 404 an outsider does.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: calendarId } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const parsed = roleChangeSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const { error } = await (supabase as any).rpc('set_shared_calendar_member_role', {
    p_calendar_id: calendarId,
    p_user_id: parsed.data.userId,
    p_role: parsed.data.role,
  })
  if (error) {
    return NextResponse.json(
      { error: error.message, code: 'SHARED_CALENDAR_ROLE_CHANGE_FAILED' },
      { status: statusForRpcError(error.code) },
    )
  }

  return NextResponse.json({ success: true })
}

/**
 * DELETE — remove a member, or leave the calendar yourself.
 *
 * The owner cannot be removed by anybody, themselves included: deleting the
 * calendar is what "I am done with this" actually means, and a calendar with no
 * owner has nobody who can administer it.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: calendarId } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const requested = new URL(request.url).searchParams.get('userId')
  // No userId means "remove me", which every member may do for themselves.
  const targetUserId = requested ?? user.id
  if (!UUID.test(targetUserId)) {
    return NextResponse.json({ error: 'Invalid user id' }, { status: 400 })
  }

  const { error } = await (supabase as any).rpc('remove_shared_calendar_member', {
    p_calendar_id: calendarId,
    p_user_id: targetUserId,
  })
  if (error) {
    return NextResponse.json(
      { error: error.message, code: 'SHARED_CALENDAR_MEMBER_REMOVE_FAILED' },
      { status: statusForRpcError(error.code) },
    )
  }

  return NextResponse.json({ success: true })
}
