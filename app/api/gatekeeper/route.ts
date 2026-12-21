import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * GET /api/gatekeeper — list pending meeting requests
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data, error } = await supabase
    .from('meeting_requests')
    .select('*')
    .eq('user_id', user.id)
    .eq('status', 'pending')
    .order('proposed_start', { ascending: true })

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ requests: data ?? [] })
}

/**
 * POST /api/gatekeeper — user decision on a meeting request
 * Body: { id: string, decision: 'accepted' | 'declined' | 'tentative' | 'counter_proposed', alternative_times?: [] }
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await request.json().catch(() => ({}))
  const { id, decision, alternative_times } = body

  const validDecisions = ['accepted', 'declined', 'tentative', 'counter_proposed']
  if (!id || !validDecisions.includes(decision)) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const { error } = await supabase
    .from('meeting_requests')
    .update({
      user_decision: decision,
      alternative_times: alternative_times ?? null,
      status: 'user_actioned',
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('user_id', user.id)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ success: true })
}
