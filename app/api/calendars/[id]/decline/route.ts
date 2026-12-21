import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

/** Decline an invitation token without exposing or deleting membership rows. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: token } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase } = auth

  const { error } = await (supabase as any).rpc('decline_shared_calendar_invitation', {
    p_token: token,
  })
  if (error) {
    const status = error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : error.code === '23505' ? 409 : 500
    return NextResponse.json({
      error: error.message,
      code: 'SHARED_CALENDAR_INVITATION_DECLINE_FAILED',
    }, { status })
  }

  return NextResponse.json({ success: true })
}
