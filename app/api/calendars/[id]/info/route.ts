import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

/** Return the minimum authenticated preview for an invitation token. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: token } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data, error } = await (supabase as any).rpc('get_shared_calendar_invitation', {
    p_token: token,
  })
  if (error) {
    const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : 500
    return NextResponse.json({
      error: error.message,
      code: 'SHARED_CALENDAR_INVITATION_INVALID',
    }, { status })
  }

  const invitation = Array.isArray(data) ? data[0] : data
  return NextResponse.json({
    id: invitation.calendar_id,
    name: invitation.calendar_name,
    color: invitation.calendar_color,
    owner_name: invitation.owner_name,
    role: invitation.role,
    expires_at: invitation.expires_at,
    accepted: Boolean(invitation.accepted),
  })
}
