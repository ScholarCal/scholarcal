import type { A2ATask } from '../types'
import type { InboundSkillRequest } from '../skillContracts'
import { assertValidTransition } from '@/lib/bookings/stateMachine'
import { StoredSkillHandler } from './baseStoredSkillHandler'
import { finishStoredSkill, loadScopedNegotiation, type StoredSkillRequest } from './shared'
import type { SkillHandlerContext } from './types'

type CancelRequest = Extract<InboundSkillRequest, { skill: 'cancel' }>

export class CancelHandler extends StoredSkillHandler<CancelRequest> {
  readonly skill = 'cancel' as const

  protected async perform(
    request: CancelRequest,
    context: SkillHandlerContext,
    row: StoredSkillRequest,
  ): Promise<A2ATask> {
    const { db, recipient } = context
    const negotiation = await loadScopedNegotiation(db, recipient, request.negotiationId)
    if (!negotiation) throw new Error('Negotiation is unavailable for cancellation')

    if (negotiation.status !== 'canceled') {
      const transition = assertValidTransition(negotiation.status, 'cancel')
      if (!transition.valid) throw new Error(transition.error)
      const { error: updateError } = await (db as any).from('agent_booking_negotiations')
        .update({ status: 'canceled' })
        .eq('id', negotiation.id)
        .eq('owner_user_id', recipient.userId)
      if (updateError) throw new Error(updateError.message)

      const { error: messageError } = await (db as any).from('agent_booking_messages').insert({
        negotiation_id: negotiation.id,
        message_type: 'cancel',
        from_agent_id: recipient.peerDid,
        payload: { reason: request.reason ?? null, source: 'a2a_cancel' },
        note: request.reason ?? null,
      })
      if (messageError) throw new Error(messageError.message)
    }

    return finishStoredSkill({
      db,
      row,
      state: 'completed',
      negotiationId: negotiation.id,
      response: { negotiationId: negotiation.id, negotiationStatus: 'canceled' },
    })
  }
}
