import type { A2ATask } from '../types'
import type { InboundSkillRequest } from '../skillContracts'
import { StoredSkillHandler } from './baseStoredSkillHandler'
import { finishStoredSkill, notifyInboundSkill, type StoredSkillRequest } from './shared'
import type { SkillHandlerContext } from './types'

type DelegateTaskRequest = Extract<InboundSkillRequest, { skill: 'delegate_task' }>

export class DelegateTaskHandler extends StoredSkillHandler<DelegateTaskRequest> {
  readonly skill = 'delegate_task' as const

  protected async perform(
    request: DelegateTaskRequest,
    context: SkillHandlerContext,
    row: StoredSkillRequest,
  ): Promise<A2ATask> {
    const { db, recipient } = context
    const sourceRef = `a2a:${recipient.peerDid}:${row.message_id}`
    const { data: task, error } = await (db as any).from('tasks').upsert({
      user_id: recipient.userId,
      title: request.title,
      notes: request.instructions ?? null,
      due_at: request.dueAt ?? null,
      priority: request.priority,
      status: 'inbox',
      source_type: 'manual',
      source_ref: sourceRef,
    }, { onConflict: 'user_id,source_type,source_ref' }).select('id, status').single()
    if (error || !task) throw new Error(error?.message ?? 'Failed to create delegated task')

    const result = await finishStoredSkill({
      db,
      row,
      state: 'completed',
      taskId: task.id,
      response: { taskId: task.id, taskStatus: task.status },
    })
    await notifyInboundSkill({
      db,
      recipient,
      row,
      entityType: 'task',
      entityId: task.id,
      title: 'Agent delegated a task',
      body: request.title,
      payload: { kind: 'a2a_delegate_task', task_id: task.id },
    })
    return result
  }
}
