import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { AgentIdentityService } from '@/lib/agent/identity'

export async function GET(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const idsParam = searchParams.get('ids')
    if (!idsParam) {
      return NextResponse.json({ error: 'Missing ids parameter' }, { status: 400 })
    }

    const ids = idsParam.split(',').filter(Boolean)
    if (ids.length === 0) {
      return NextResponse.json({ negotiations: [] })
    }

    const profile = await new AgentIdentityService(supabase).getOrCreateProfile(user.id)

    const { data: negotiations, error } = await supabase
      .from('agent_negotiations')
      .select('conversation_id, status, subject, agreed_time_start, agreed_time_end')
      .in('conversation_id', ids)
      .or(`initiator_agent_id.eq.${profile.id},responder_agent_id.eq.${profile.id}`)

    if (error) {
      console.error('[negotiations/status] query error:', error)
      return NextResponse.json({ error: 'Failed to fetch status' }, { status: 500 })
    }

    return NextResponse.json({
      negotiations: (negotiations ?? []).map(n => ({
        conversationId: n.conversation_id,
        status: n.status,
        subject: n.subject,
        agreedTimeStart: n.agreed_time_start ?? undefined,
        agreedTimeEnd: n.agreed_time_end ?? undefined,
      })),
    })
  } catch (err) {
    console.error('[negotiations/status] error:', err)
    return NextResponse.json({ error: 'Internal error' }, { status: 500 })
  }
}
