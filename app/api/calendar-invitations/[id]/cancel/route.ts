import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase } = auth

  const { id } = await params
  const { data, error } = await (supabase as any).rpc('cancel_calendar_event_invitation', {
    p_invitation_id: id,
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (data !== true) return NextResponse.json({ error: 'Active outgoing invitation not found' }, { status: 404 })
  return NextResponse.json({ cancelled: true, recipient_copy: 'cancelled_if_present' })
}
