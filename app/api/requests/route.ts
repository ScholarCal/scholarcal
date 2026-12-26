import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  normalizeCalendarInvite,
  currentOffer,
  normalizeA2AMeetingRequest,
  normalizeEventInvite,
  normalizeMeetingRequest,
  type MeetingMessageRow,
  type PendingRequest,
} from '@/lib/requests/pendingRequests'

export const dynamic = 'force-dynamic'

/**
 * GET /api/requests — the unified accept/decline queue: incoming meeting
 * proposals (from other users' agents) and pending shared-calendar invites.
 */
export async function GET(request: Request = new Request('http://localhost')) {
  const auth = await authenticateRequest(request)
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { supabase, user } = auth

  const requests: PendingRequest[] = []

  // 1. Incoming meeting proposals for this user's agent
  try {
    const { data: profile, error: profileError } = await (supabase as any).from('agent_profiles').select('id').eq('user_id', user.id).maybeSingle()
    if (profileError) throw new Error('Agent profile lookup failed')

    // Reading an inbox must never accept or counter a meeting.
    // Surface only proposals that still need a human: either untouched
    // (pending) or flipped to requires_user_confirmation by processing.
    // Auto-accepted/countered/declined ones are already resolved and excluded.
    const { data: rows } = await (supabase as any)
      .from('agent_messages')
      .select('id, conversation_id, from_agent_id, payload, status, requires_user_confirmation')
      .eq('to_agent_id', profile?.id ?? '00000000-0000-0000-0000-000000000000')
      .in('message_type', ['meeting_proposal', 'counter_proposal'])
      .neq('status', 'expired')
      .or('status.eq.pending,requires_user_confirmation.eq.true')

    const proposals = (rows ?? []) as Array<{
      id: string
      conversation_id: string
      from_agent_id: string
      payload: unknown
    }>

    if (proposals.length > 0) {
      const conversationIds = Array.from(new Set(proposals.map((m) => m.conversation_id)))
      const { data: negotiations } = await supabase
        .from('agent_negotiations')
        .select('conversation_id, id, subject, status')
        .in('conversation_id', conversationIds)
      type Conversation = { conversation_id: string; id: string; subject: string | null; status: string }
      const negByConv = new Map(((negotiations ?? []) as Conversation[]).map(n => [n.conversation_id, n]))

      // Skip proposals whose negotiation already closed (agreed/declined/cancelled).
      const openProposals = proposals.filter((msg) => {
        const neg = negByConv.get(msg.conversation_id)
        return !neg || neg.status === 'open'
      })
      const senderIds = Array.from(new Set(openProposals.map((m) => m.from_agent_id)))
      const { data: senders } = senderIds.length > 0
        ? await supabase.from('agent_profiles').select('id, display_name').in('id', senderIds)
        : { data: [] }
      // Generated types lag agent_profiles; keep the projection narrow and typed here.
      const senderNameById = new Map(((senders ?? []) as Array<{ id: string; display_name: string | null }>).map((s) => [s.id, s.display_name]))

      for (const msg of openProposals) {
        const neg = negByConv.get(msg.conversation_id)
        requests.push(
          normalizeMeetingRequest({
            id: msg.id,
            fromDisplayName: senderNameById.get(msg.from_agent_id) ?? 'Someone',
            subject: neg?.subject ?? null,
            negotiationId: neg?.id ?? null,
            payload: msg.payload as MeetingMessageRow['payload'],
          }),
        )
      }
    }
  } catch {
    // agent surface is best-effort; never fail the whole queue
  }

  // 2. Durable paired-agent (A2A) meeting proposals. These use the newer
  // booking tables rather than agent_messages, so they must be projected into
  // the same actionable queue explicitly.
  try {
    // A counter to our own proposal is mirrored onto an outbound task.
    // It has no inbound request id. Only peer-proposed slots are actionable.
    const [{ data: inboundRows }, { data: outboundRows }] = await Promise.all([
      (supabase as any).from('a2a_inbound_requests')
        .select('id,local_did,peer_did,negotiation_id,task_state,created_at')
        .eq('user_id', user.id)
        .in('skill', ['schedule_meeting', 'reschedule'])
        .eq('task_state', 'input-required')
        .order('created_at', { ascending: false }).limit(50),
      (supabase as any).from('a2a_outbound_tasks')
        .select('id,local_did,peer_did,negotiation_id,created_at')
        .eq('user_id', user.id)
        .eq('status', 'input-required')
        .order('created_at', { ascending: false }).limit(50),
    ])
    type Task = { id: string; local_did: string; peer_did: string; negotiation_id: string; outbound?: boolean }
    const tasks: Task[] = [...(inboundRows ?? []), ...(outboundRows ?? []).map((row: Task) => ({ ...row, outbound: true }))]
      .filter(row => row.negotiation_id)
    if (tasks.length > 0) {
      const negotiationIds = [...new Set(tasks.map(row => row.negotiation_id))]
      const peerDids = [...new Set(tasks.map(row => row.peer_did))]
      const [{ data: negotiations }, { data: candidates }, { data: pairs }] = await Promise.all([
        (supabase as any)
          .from('agent_booking_negotiations')
          .select('id,title,duration_minutes,status,metadata')
          .in('id', negotiationIds),
        (supabase as any)
          .from('agent_booking_candidates')
          .select('id,negotiation_id,start_time,end_time,status,rank,proposed_by_agent_id,created_at')
          .in('negotiation_id', negotiationIds)
          .in('status', ['proposed', 'rejected'])
          .order('rank', { ascending: true }),
        (supabase as any)
          .from('claw_agent_pairs')
          .select('peer_did,peer_human_name,peer_contact_email')
          .eq('user_id', user.id)
          .in('peer_did', peerDids),
      ])

      const negotiationById = new Map((negotiations ?? []).map((row: any) => [row.id, row]))
      const peerNameByDid = new Map<string, string>((pairs ?? []).map((row: any) => [
        row.peer_did,
        row.peer_human_name ?? row.peer_contact_email ?? 'Connected agent',
      ]))
      type Candidate = { id: string; start_time: string; end_time: string; proposed_by_agent_id: string; status: string; created_at?: string }
      const candidatesByNegotiation = new Map<string, Candidate[]>()
      for (const candidate of candidates ?? []) {
        const current = candidatesByNegotiation.get(candidate.negotiation_id) ?? []
        current.push(candidate)
        candidatesByNegotiation.set(candidate.negotiation_id, current)
      }

      const seen = new Set<string>()
      for (const row of tasks) {
        const negotiation = negotiationById.get(row.negotiation_id) as any
        if (!negotiation || seen.has(row.negotiation_id) || !['proposed', 'countered'].includes(negotiation.status)) continue
        const move = negotiation.metadata?.pendingMove
        const all = candidatesByNegotiation.get(row.negotiation_id) ?? []
        const round = move ? all.filter(c => c.id === move.candidateId) : currentOffer(negotiation.status, all)
        if (!move && round.length && round.every(c => c.proposed_by_agent_id === row.local_did)) continue
        if (row.outbound && (move || negotiation.status !== 'countered' || !round.length)) continue
        const offers = round.filter(c => c.status === 'proposed' && (move || c.proposed_by_agent_id !== row.local_did))
          .map(c => ({ id: c.id, start: c.start_time, end: c.end_time }))
        seen.add(row.negotiation_id)
        requests.push(normalizeA2AMeetingRequest({
          id: row.id,
          negotiationId: row.negotiation_id,
          localAgentId: row.local_did,
          fromDisplayName: peerNameByDid.get(row.peer_did) ?? 'Connected agent',
          title: negotiation.metadata?.pendingMove ? 'Reschedule ' + negotiation.title : negotiation.title,
          durationMinutes: negotiation.duration_minutes,
          candidates: offers,
        }))
      }
    }
  } catch {
    // The A2A tables may be absent during a rolling deployment.
  }

  // 3. Email-bound shared-calendar invitations use their stored identity/role.
  // Link tokens are never returned by this inbox.
  const { data: calendarInvites, error: calendarInviteError } = await (supabase as any).rpc('pending_shared_calendar_invitations')
  if (calendarInviteError) return NextResponse.json({ error: 'Shared calendar invitations could not be loaded.' }, { status: 503 })
  for (const invite of calendarInvites ?? []) requests.push(normalizeCalendarInvite(invite))

  // 4. Fixed-time calendar event and scheduled meeting invitations.
  try {
    const { data: eventInvites } = await (supabase as any)
      .from('calendar_event_invitations')
      .select('id,event_title,sender_name,proposed_start_time,proposed_end_time,event_description,event_location,message')
      .eq('recipient_user_id', user.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(100)
    for (const invite of eventInvites ?? []) requests.push(normalizeEventInvite(invite))
  } catch {
    // Migration may not be present during a rolling deployment.
  }

  return NextResponse.json({ requests })
}
