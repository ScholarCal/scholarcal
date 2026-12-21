import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  type ContactConnectionRow,
  type ContactRequestRow,
  toContactConnectionView,
} from '@/lib/contacts/connections'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }
  const { supabase, user } = auth

  const includeRevoked = new URL(request.url).searchParams.get('include_revoked') === 'true'
  let query = (supabase as any)
    .from('contact_connections')
    .select('id, user_a_id, user_b_id, source_request_id, status, created_at, updated_at, revoked_at')
    .or(`user_a_id.eq.${user.id},user_b_id.eq.${user.id}`)
    .order('created_at', { ascending: false })

  if (!includeRevoked) query = query.eq('status', 'active')
  const { data: rows, error } = await query.limit(100)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const connections = (rows ?? []) as ContactConnectionRow[]
  const requestIds = connections.flatMap((row) => row.source_request_id ? [row.source_request_id] : [])
  if (requestIds.length === 0) return NextResponse.json({ connections: [] })

  const { data: requestRows, error: requestsError } = await (supabase as any)
    .from('contact_connection_requests')
    .select('id, requester_user_id, recipient_user_id, requester_name, requester_email, recipient_name, recipient_email, status, created_at, responded_at')
    .in('id', requestIds)
  if (requestsError) return NextResponse.json({ error: requestsError.message }, { status: 500 })

  const byId = new Map(((requestRows ?? []) as ContactRequestRow[]).map((row) => [row.id, row]))
  return NextResponse.json({
    connections: connections.flatMap((row) => {
      const source = row.source_request_id ? byId.get(row.source_request_id) : null
      return source ? [toContactConnectionView(row, source, user.id)] : []
    }),
  })
}
