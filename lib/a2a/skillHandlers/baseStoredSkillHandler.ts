import type { A2ATask } from '../types'
import type { InboundSkillRequest } from '../skillContracts'
import type { SkillHandler, SkillHandlerContext } from './types'
import { reserveStoredSkill, finishStoredSkill, loadStoredSkillTask, taskFromStoredSkill, type StoredSkillRequest } from './shared'

type StoredSkill = Exclude<InboundSkillRequest['skill'], 'schedule_meeting'>

/**
 * Template Method: 4 of the 5 A2A skills (all but schedule_meeting) share the
 * same "reserve an idempotent row, run the skill, finish or fail the row"
 * shape. Concrete handlers only implement perform() — the reserve/idempotency/
 * failure bookkeeping lives here once instead of duplicated per skill.
 */
export abstract class StoredSkillHandler<TRequest extends { skill: StoredSkill }>
  implements SkillHandler<TRequest>
{
  abstract readonly skill: TRequest['skill']

  async handle(request: TRequest, messageId: string, context: SkillHandlerContext): Promise<A2ATask> {
    const reserved = await reserveStoredSkill({
      db: context.db,
      recipient: context.recipient,
      messageId,
      skill: this.skill,
    })
    if (reserved.row.skill !== request.skill) {
      throw new Error('messageId was already used for a different A2A skill')
    }
    if (!reserved.created) {
      return (await loadStoredSkillTask(context.db, context.recipient, reserved.row.id)) ?? taskFromStoredSkill(reserved.row)
    }

    try {
      return await this.perform(request, context, reserved.row)
    } catch (error) {
      await finishStoredSkill({
        db: context.db,
        row: reserved.row,
        state: 'failed',
        response: { error: 'REQUEST_REJECTED' },
      }).catch(() => {})
      throw error
    }
  }

  protected abstract perform(
    request: TRequest,
    context: SkillHandlerContext,
    row: StoredSkillRequest,
  ): Promise<A2ATask>
}
