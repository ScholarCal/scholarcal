import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { calendarInvitationErrorStatus } from '@/lib/invitations/calendarInvitations'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { id } = await params
  const { data, error } = await (supabase as any).rpc('accept_calendar_event_invitation', {
    p_invitation_id: id,
  })
  if (error) {
    return NextResponse.json(
      { error: error.message, code: error.code ?? 'INVITATION_ACCEPT_FAILED' },
      { status: calendarInvitationErrorStatus(error) },
    )
  }

  const result = Array.isArray(data) ? data[0] : data
  if (result?.invitation_status === 'cancelled') {
    return NextResponse.json(
      { acknowledged: false, finalized: false, status: 'cancelled', error: 'The sender event is no longer active' },
      { status: 409 },
    )
  }

  const negotiating = result?.requires_negotiation === true
  return NextResponse.json({
    acknowledged: true,
    finalized: !negotiating,
    status: result?.invitation_status,
    participant_id: result?.participant_id,
    recipient_event_id: result?.recipient_event_id ?? null,
    negotiation: negotiating
      ? { job_id: result?.negotiation_job_id, status: result?.negotiation_job_status ?? 'pending' }
      : null,
  }, { status: negotiating ? 202 : 200 })
}
