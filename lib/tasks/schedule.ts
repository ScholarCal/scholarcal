type ScheduleTaskBlockInput = {
  start_time: string
  end_time: string
  tentative?: boolean
  idempotency_key: string
}

type ScheduleTaskBlockOptions = {
  auditSource?: string
  actorType?: 'user' | 'system'
  actorId?: string
}

export async function scheduleTaskBlock({
  db,
  userId,
  taskId,
  input,
  options,
}: {
  db: any
  userId: string
  taskId: string
  input: ScheduleTaskBlockInput
  options?: ScheduleTaskBlockOptions
}) {
  const start = new Date(input.start_time)
  const end = new Date(input.end_time)

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    throw new Error('Invalid time range')
  }

  const { data: task, error: taskError } = await db
    .from('tasks')
    .select('*')
    .eq('id', taskId)
    .eq('user_id', userId)
    .single()

  if (taskError || !task) {
    throw new Error('Task not found')
  }

  const { data: existingByKey, error: keyError } = await db
    .from('task_blocks')
    .select('id, task_id, user_event_id, block_state, start_time, end_time')
    .eq('user_id', userId)
    .eq('idempotency_key', input.idempotency_key)
    .maybeSingle()

  if (keyError) {
    throw new Error(keyError.message)
  }

  if (existingByKey) {
    return {
      task,
      task_block: existingByKey,
      idempotent: true,
    }
  }

  const eventStatus = input.tentative ? 'tentative' : 'scheduled'

  const { data: userEvent, error: userEventError } = await db
    .from('user_events')
    .insert({
      user_id: userId,
      title: task.title,
      description: task.notes,
      start_time: input.start_time,
      end_time: input.end_time,
      status: eventStatus,
      kind: 'task_block',
      task_id: taskId,
      color: '#0f766e',
      all_day: false,
      location: null,
      is_recurring: false,
    })
    .select('*')
    .single()

  if (userEventError || !userEvent) {
    throw new Error(userEventError?.message ?? 'Failed to create task block event')
  }

  const blockState = input.tentative ? 'tentative' : 'confirmed'

  const { data: block, error: blockError } = await db
    .from('task_blocks')
    .insert({
      task_id: taskId,
      user_event_id: userEvent.id,
      user_id: userId,
      block_state: blockState,
      start_time: input.start_time,
      end_time: input.end_time,
      idempotency_key: input.idempotency_key,
    })
    .select('*')
    .single()

  if (blockError || !block) {
    await db
      .from('user_events')
      .delete()
      .eq('id', userEvent.id)
      .eq('user_id', userId)

    throw new Error(blockError?.message ?? 'Failed to create task block')
  }

  const nextTaskStatus = task.status === 'completed' ? task.status : 'scheduled'

  const { data: updatedTask } = await db
    .from('tasks')
    .update({
      status: nextTaskStatus,
      updated_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .eq('user_id', userId)
    .select('*')
    .single()

  await db.from('audit_events').insert({
    user_id: userId,
    entity_type: 'task',
    entity_id: taskId,
    event_type: 'TASK_BLOCK_SCHEDULED',
    actor_type: options?.actorType ?? 'user',
    actor_id: options?.actorId ?? userId,
    payload: {
      source: options?.auditSource ?? 'lib/tasks/schedule',
      task_block_id: block.id,
      user_event_id: userEvent.id,
      tentative: input.tentative ?? true,
    },
  })

  return {
    task: updatedTask ?? task,
    task_block: block,
    user_event: userEvent,
    idempotent: false,
  }
}
