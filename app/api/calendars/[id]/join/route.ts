import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

function invitationStatus(code?: string) {
  if (code === '42501') return 403
  if (code === 'P0002') return 404
  if (code === '23505') return 409
  return 500
}

/**
 * PROTECTED SURFACE — accept only the invitation identity and role stored server-side.
 * Invariant: token acceptance is email-bound when requested, one-time, and idempotent for the same user.
 * Governing requirements: SHR-003..005 (docs/spec/agents-contacts.md)
 * Regression tests: app/api/calendars/sharedCalendarStability.test.ts
 * If behavior must change: follow docs/spec/MASTER_SPEC.md §11.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: token } = await params
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { data, error } = await (supabase as any).rpc('accept_shared_calendar_invitation', {
    p_token: token,
  })
  if (error) {
    return NextResponse.json({
      error: error.message,
      code: 'SHARED_CALENDAR_INVITATION_ACCEPT_FAILED',
    }, { status: invitationStatus(error.code) })
  }

  const result = Array.isArray(data) ? data[0] : data
  return NextResponse.json({
    success: true,
    membership: result?.membership ?? null,
    idempotent: Boolean(result?.idempotent),
  }, { status: result?.idempotent ? 200 : 201 })
}
