import type { A2ATask } from '../types'
import type { InboundSkillRequest } from '../skillContracts'
import { assertValidTransition } from '@/lib/bookings/stateMachine'
import { StoredSkillHandler } from './baseStoredSkillHandler'
import {
  buildEvaluatorForUser,
  finishStoredSkill,
  loadScopedNegotiation,
  notifyInboundSkill,
  proposedInterval,
  type StoredSkillRequest,
} from './shared'
import type { SkillHandlerContext } from './types'

type RescheduleRequest = Extract<InboundSkillRequest, { skill: 'reschedule' }>

export class RescheduleHandler extends StoredSkillHandler<RescheduleRequest> {
  readonly skill = 'reschedule' as const

  protected async perform(
    request: RescheduleRequest,
    context: SkillHandlerContext,
    row: StoredSkillRequest,
  ): Promise<A2ATask> {
    const { db, recipient } = context
    const negotiation = await loadScopedNegotiation(db, recipient, request.negotiationId)
    if (!negotiation) throw new Error('Negotiation is unavailable for reschedule')
    // Paired moves are delivered atomically with their stored inbound task.
    // Replays use the stored result. A fresh message cannot counter that move.
    if (negotiation.status === 'agreed' || negotiation.metadata?.pendingMove) {
      throw new Error('Paired meeting requires an owner decision')
    }
    const transition = assertValidTransition(negotiation.status, 'counter')
    if (!transition.valid) throw new Error(transition.error)

    const expectedDurationMs = Number(negotiation.duration_minutes) * 60_000
    if (request.proposedTimes.some((slot) => (
      new Date(slot.end).getTime() - new Date(slot.start).getTime() !== expectedDurationMs
    ))) {
      throw new Error(`Every proposed time must be ${negotiation.duration_minutes} minutes`)
    }

    const evaluator = await buildEvaluatorForUser(db, recipient.userId, request.proposedTimes)
    const ranked = evaluator.rank(request.proposedTimes)
    const candidates = ranked.map((candidate, rank) => ({
      negotiation_id: negotiation.id,
      proposed_by_agent_id: recipient.peerDid,
      start_time: candidate.slot.start,
      end_time: candidate.slot.end,
      timezone: request.timezone,
      status: candidate.hasConflict ? 'rejected' : 'proposed',
      rank,
    }))
    const { error: candidateError } = await (db as any)
      .from('agent_booking_candidates').insert(candidates)
    if (candidateError) throw new Error(candidateError.message)

    const { error: messageError } = await (db as any).from('agent_booking_messages').insert({
      negotiation_id: negotiation.id,
      message_type: 'counter',
      from_agent_id: recipient.peerDid,
      payload: { slot_count: candidates.length, source: 'a2a_reschedule' },
      note: request.message ?? null,
    })
    if (messageError) throw new Error(messageError.message)

    const { error: updateError } = await (db as any).from('agent_booking_negotiations')
      .update({ status: 'countered' })
      .eq('id', negotiation.id)
      .eq('owner_user_id', recipient.userId)
    if (updateError) throw new Error(updateError.message)

    const availableCandidateCount = ranked.filter((candidate) => !candidate.hasConflict).length
    const task = await finishStoredSkill({
      db,
      row,
      state: 'input-required',
      negotiationId: negotiation.id,
      response: {
        negotiationId: negotiation.id,
        negotiationStatus: 'countered',
        availableCandidateCount,
      },
    })
    await notifyInboundSkill({
      db,
      recipient,
      row,
      entityType: 'booking',
      entityId: negotiation.id,
      title: 'Agent reschedule request',
      body: `Review replacement times for “${negotiation.title}”.`,
      payload: { kind: 'a2a_reschedule', negotiation_id: negotiation.id, ...proposedInterval(candidates) },
    })
    return task
  }
}
