import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getPeerTask } from '@/lib/a2a/client'
import { applyRemoteTaskState } from '@/lib/a2a/outbound'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const { data: owned, error } = await (supabase as any).from('agent_booking_negotiations')
    .select('id,title,status,agreed_candidate_id,updated_at,metadata')
    .eq('id', params.id).eq('owner_user_id', user.id).maybeSingle()
  if (error) return NextResponse.json({ error: error.message, code: 'STATUS_FETCH_FAILED' }, { status: 500 })
  if (!owned) return NextResponse.json({ error: 'Negotiation not found', code: 'NOT_FOUND' }, { status: 404 })

  // Refresh while the user is watching. This complements the scheduled worker
  // and prevents a stalled cron from leaving the proposal card spinning.
  const { data: outbound } = await (supabase as any).from('a2a_outbound_tasks')
    .select('id,user_id,negotiation_id,local_did,peer_did,endpoint,remote_task_id,status,attempts')
    .eq('user_id', user.id).eq('negotiation_id', params.id).maybeSingle()
  if (outbound && ['submitted', 'working', 'input-required'].includes(outbound.status)) {
    try {
      const serviceDb = createAdminClient()
      const remote = await getPeerTask({
        db: serviceDb,
        localDid: outbound.local_did,
        peerDid: outbound.peer_did,
        endpoint: outbound.endpoint,
        taskId: outbound.remote_task_id,
      })
      await (serviceDb as any).from('a2a_outbound_tasks').update({
        status: remote.status.state,
        response: remote,
        attempts: (outbound.attempts ?? 0) + 1,
        last_polled_at: new Date().toISOString(),
        last_error: null,
        updated_at: new Date().toISOString(),
      }).eq('id', outbound.id).eq('user_id', user.id)
      await applyRemoteTaskState(serviceDb, params.id, remote)
    } catch (caught) {
      console.warn('[a2a.status.refresh_failed]', {
        negotiationId: params.id,
        error: caught instanceof Error ? caught.message : String(caught),
      })
    }
  }

  const [{ data: negotiation }, { data: candidates }] = await Promise.all([
    (supabase as any).from('agent_booking_negotiations')
      .select('id,title,status,agreed_candidate_id,updated_at,metadata')
      .eq('id', params.id).eq('owner_user_id', user.id).maybeSingle(),
    (supabase as any).from('agent_booking_candidates')
      .select('id,start_time,end_time,timezone,status,rank')
      .eq('negotiation_id', params.id)
      .in('status', ['proposed', 'accepted'])
      .order('rank', { ascending: true }),
  ])

  const { metadata, ...visible } = negotiation ?? owned
  const move = metadata?.pendingMove
  return NextResponse.json({ success: true, negotiation: { ...visible, reschedule: !!move },
    candidates: (candidates ?? []).filter((c: any) => !move || c.id === move.candidateId) })
}
