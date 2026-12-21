import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'

export const dynamic = 'force-dynamic'

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> | { id: string } },
) {
  // Bearer first, cookies as fallback: the phone opens a proposal with a token
  // and no cookies, and a cookie-only handler answered it 401 before any
  // accept/decline control could appear. API keys stay refused (no scope), and
  // the client is the caller's own, so RLS still applies to the reads below.
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  const { supabase, user } = auth
  const params = await context.params

  const { data: negotiation, error } = await (supabase as any)
    .from('agent_booking_negotiations')
    .select('*')
    .eq('id', params.id)
    .eq('owner_user_id', user.id)
    .maybeSingle()

  if (error) return NextResponse.json({ error: error.message, code: 'NEGOTIATION_FETCH_FAILED' }, { status: 500 })
  if (!negotiation) return NextResponse.json({ error: 'Not found', code: 'NOT_FOUND' }, { status: 404 })

  const { data: candidates } = await (supabase as any)
    .from('agent_booking_candidates')
    .select('*')
    .eq('negotiation_id', params.id)

  const { data: messages } = await (supabase as any)
    .from('agent_booking_messages')
    .select('*')
    .eq('negotiation_id', params.id)
    .order('created_at', { ascending: true })

  return NextResponse.json({ success: true, data: { negotiation, candidates: candidates ?? [], messages: messages ?? [] } })
}
