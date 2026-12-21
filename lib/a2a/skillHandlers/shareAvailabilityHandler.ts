import type { A2ATask } from '../types'
import type { InboundSkillRequest } from '../skillContracts'
import { AvailabilityDataScope } from '../availabilityScope'
import { StoredSkillHandler } from './baseStoredSkillHandler'
import { buildEvaluatorForUser, finishStoredSkill, type StoredSkillRequest } from './shared'
import type { SkillHandlerContext } from './types'

type ShareAvailabilityRequest = Extract<InboundSkillRequest, { skill: 'share_availability' }>

export class ShareAvailabilityHandler extends StoredSkillHandler<ShareAvailabilityRequest> {
  readonly skill = 'share_availability' as const

  protected async perform(
    request: ShareAvailabilityRequest,
    context: SkillHandlerContext,
    row: StoredSkillRequest,
  ): Promise<A2ATask> {
    const evaluator = await buildEvaluatorForUser(context.db, context.recipient.userId, request.candidateTimes)
    const view = new AvailabilityDataScope(evaluator).query(request.candidateTimes)
    return finishStoredSkill({
      db: context.db,
      row,
      state: 'completed',
      response: {
        timezone: request.timezone,
        ...view,
      },
    })
  }
}
