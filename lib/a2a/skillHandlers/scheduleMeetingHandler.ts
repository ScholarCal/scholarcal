import type { A2ATask } from '../types'
import type { InboundMeetingProposal } from '../skillContracts'
import { SlotEvaluator } from '@/lib/agent/slotEvaluator'
import { loadBookingTask, proposedInterval, taskFromBooking } from './shared'
import type { SkillHandler, SkillHandlerContext } from './types'

/**
 * Doesn't share the idempotent-row shape of the other 4 skills (it keys
 * idempotency off agent_booking_negotiations directly), so it implements
 * SkillHandler directly instead of extending StoredSkillHandler.
 */
export class ScheduleMeetingHandler implements SkillHandler<InboundMeetingProposal> {
  readonly skill = 'schedule_meeting' as const

  async handle(
    proposal: InboundMeetingProposal,
    messageId: string,
    context: SkillHandlerContext,
  ): Promise<A2ATask> {
    const { db, recipient } = context
    const { data: existing } = await (db as any).from('a2a_inbound_requests')
      .select('negotiation_id').eq('peer_did', recipient.peerDid).eq('message_id', messageId).maybeSingle()
    if (existing?.negotiation_id) {
      const task = await loadBookingTask(db, existing.negotiation_id)
      if (task) return task
    }

    const starts = proposal.proposedTimes.map((slot) => new Date(slot.start).getTime())
    const ends = proposal.proposedTimes.map((slot) => new Date(slot.end).getTime())
    const timeframeStart = new Date(Math.min(...starts)).toISOString()
    const timeframeEnd = new Date(Math.max(...ends)).toISOString()
    const { data: events } = await (db as any).from('user_events')
      .select('start_time, end_time, status').eq('user_id', recipient.userId)
      .lt('start_time', timeframeEnd).gt('end_time', timeframeStart)
    const ranked = new SlotEvaluator((events ?? []).filter((event: { status: string }) => event.status !== 'agent_job')).rank(proposal.proposedTimes)
    const { data: booking, error: bookingError } = await (db as any).from('agent_booking_negotiations').insert({
      owner_user_id: recipient.userId,
      host_agent_id: recipient.localDid,
      guest_agent_id: recipient.peerDid,
      guest_endpoint: recipient.peerProxyOrigin,
      title: proposal.title,
      duration_minutes: proposal.durationMinutes,
      timeframe_start: timeframeStart,
      timeframe_end: timeframeEnd,
      timezone: proposal.timezone,
      status: 'proposed',
      idempotency_key: `a2a:${recipient.peerDid}:${messageId}`,
      metadata: {
        protocol: 'a2a', conversationId: messageId,
        senderContactEmail: proposal.senderContactEmail ?? null, message: proposal.message ?? null,
        availableCandidateCount: ranked.filter((slot) => !slot.hasConflict).length,
      },
    }).select('id, status, agreed_candidate_id, metadata').single()
    if (bookingError || !booking) throw new Error(bookingError?.message ?? 'Failed to create A2A negotiation')

    const candidates = ranked.map((ranking, index) => ({
      negotiation_id: booking.id,
      proposed_by_agent_id: recipient.peerDid,
      start_time: ranking.slot.start,
      end_time: ranking.slot.end,
      timezone: proposal.timezone,
      status: ranking.hasConflict ? 'rejected' : 'proposed',
      rank: index,
    }))
    const { error: candidateError } = await (db as any).from('agent_booking_candidates').insert(candidates)
    if (candidateError) throw new Error(candidateError.message)

    const { error: requestError } = await (db as any).from('a2a_inbound_requests').insert({
      user_id: recipient.userId,
      local_did: recipient.localDid,
      peer_did: recipient.peerDid,
      message_id: messageId,
      negotiation_id: booking.id,
    })
    if (requestError) throw new Error(requestError.message)

    await (db as any).from('notification_queue').insert({
      user_id: recipient.userId,
      entity_type: 'booking',
      entity_id: booking.id,
      channel: 'in_app',
      title: 'Agent meeting proposal',
      body: `Review proposed times for “${proposal.title}”.`,
      payload: { kind: 'a2a_meeting_proposal', negotiation_id: booking.id, ...proposedInterval(candidates) },
      scheduled_for: new Date().toISOString(),
      status: 'sent',
      sent_at: new Date().toISOString(),
      idempotency_key: `a2a-proposal:${recipient.peerDid}:${messageId}`,
    }).then(() => {}, () => {})

    return taskFromBooking(booking)
  }
}
