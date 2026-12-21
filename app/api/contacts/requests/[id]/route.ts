import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

/** Cancel one of the current user's still-pending outgoing requests. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { id } = await params
  const { data, error } = await (supabase as any).rpc('cancel_contact_connection_request', {
    p_request_id: id,
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (data !== true) return NextResponse.json({ error: 'Pending outgoing request not found' }, { status: 404 })
  return NextResponse.json({ cancelled: true })
}
