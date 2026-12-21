import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  CONTACT_REQUEST_STATUSES,
  type ContactRequestRow,
  toContactRequestView,
} from '@/lib/contacts/connections'

export const dynamic = 'force-dynamic'

/** List the current user's incoming and outgoing bilateral contact requests. */
export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const url = new URL(request.url)
  const direction = url.searchParams.get('direction') ?? 'all'
  const requestedStatus = url.searchParams.get('status') ?? 'pending'

  if (!['all', 'incoming', 'outgoing'].includes(direction)) {
    return NextResponse.json({ error: 'Invalid request direction' }, { status: 400 })
  }
  if (
    requestedStatus !== 'all'
    && !CONTACT_REQUEST_STATUSES.includes(requestedStatus as (typeof CONTACT_REQUEST_STATUSES)[number])
  ) {
    return NextResponse.json({ error: 'Invalid request status' }, { status: 400 })
  }

  let query = (supabase as any)
    .from('contact_connection_requests')
    .select('id, requester_user_id, recipient_user_id, requester_name, requester_email, recipient_name, recipient_email, status, created_at, responded_at')

  if (direction === 'incoming') query = query.eq('recipient_user_id', user.id)
  else if (direction === 'outgoing') query = query.eq('requester_user_id', user.id)
  else query = query.or(`requester_user_id.eq.${user.id},recipient_user_id.eq.${user.id}`)

  if (requestedStatus !== 'all') query = query.eq('status', requestedStatus)

  const { data, error } = await query.order('created_at', { ascending: false }).limit(100)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({
    requests: ((data ?? []) as ContactRequestRow[]).map((row) => toContactRequestView(row, user.id)),
  })
}
