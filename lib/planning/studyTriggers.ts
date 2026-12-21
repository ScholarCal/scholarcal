import { CATCH_UP_WINDOW_DAYS, DEFAULT_PREFERENCES, generateStudyBlocks, type StudyPreferences } from './studyPlanner'
import { scheduleTaskBlock } from '@/lib/tasks/schedule'
import { findDuplicateActiveTask } from '@/lib/tasks/dedup'
import { getTimezoneOffsetMinutes } from '@/lib/utils/timezone'

/** How long after the due date an assignment still gets catch-up blocks. */
export const OVERDUE_GRACE_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

type SupportedTaskPriority = 'low' | 'medium' | 'high'
type SupportedTaskSourceType = 'manual' | 'canvas_assignment' | 'calendar_event'

export const STUDY_TRIGGER_KEYWORDS = /\b(exam|midterm|final|test|quiz|assignment|problem set|homework|project|paper|essay|lab|review)\b/i

export function shouldAutoPlanTask(input: {
  title: string
  notes?: string | null
  due_at?: string | null
  priority?: SupportedTaskPriority | null
  source_type?: SupportedTaskSourceType | null
}) {
  if (!input.due_at) return false
  if (input.source_type === 'canvas_assignment' || input.source_type === 'calendar_event') return true
  if (STUDY_TRIGGER_KEYWORDS.test(input.title) || STUDY_TRIGGER_KEYWORDS.test(input.notes ?? '')) return true
  return input.priority === 'high'
}

export function estimateStudyHours(input: {
  title: string
  notes?: string | null
  priority?: SupportedTaskPriority | null
  source_type?: SupportedTaskSourceType | null
}) {
  const text = `${input.title} ${input.notes ?? ''}`.toLowerCase()

  if (/(final|midterm|exam)/i.test(text)) return 6
  if (/(project|paper|essay|presentation)/i.test(text)) return 4
  if (/(assignment|problem set|homework|lab)/i.test(text)) return 3
  if (/(quiz)/i.test(text)) return 2
  if (input.source_type === 'canvas_assignment') return 3

  if (input.priority === 'high') return 4
  if (input.priority === 'medium') return 2
  return 1
}

function planningWindowStart(dueAtIso: string, now: Date) {
  const dueAt = new Date(dueAtIso)
  return new Date(Math.min(dueAt.getTime(), now.getTime()))
}

async function loadBusyWindows({
  db,
  userId,
  taskId,
  dueAtIso,
  now,
}: {
  db: any
  userId: string
  taskId: string
  dueAtIso: string
  now: Date
}) {
  const startIso = planningWindowStart(dueAtIso, now).toISOString()
  // Overdue tasks are planned in a catch-up window after `now`, so the busy
  // window must extend past the (past) due date to see real conflicts.
  const endIso = new Date(
    Math.max(new Date(dueAtIso).getTime(), now.getTime() + CATCH_UP_WINDOW_DAYS * DAY_MS),
  ).toISOString()

  const { data: userEvents, error: userEventsError } = await db
    .from('user_events')
    .select('start_time,end_time,status,task_id')
    .eq('user_id', userId)
    .neq('status', 'canceled')
    .gte('end_time', startIso)
    .lte('start_time', endIso)

  if (userEventsError) throw new Error(userEventsError.message)

  const { data: externalEvents, error: externalEventsError } = await db
    .from('external_events')
    .select('start_time,end_time,source_type,external_event_id')
    .eq('user_id', userId)
    .eq('is_stale', false)
    .gte('end_time', startIso)
    .lte('start_time', endIso)

  if (externalEventsError) throw new Error(externalEventsError.message)

  const windows = [...(userEvents ?? []), ...(externalEvents ?? [])]
    .filter((row: any) => row.task_id == null || row.task_id !== taskId)
    .map((row: any) => ({
      start_time: row.start_time,
      end_time: row.end_time,
    }))

  return windows
}

async function upsertSourceTask({
  db,
  userId,
  sourceType,
  sourceRef,
  title,
  notes,
  dueAt,
  priority,
  estimatedHours,
  metadata,
}: {
  db: any
  userId: string
  sourceType: SupportedTaskSourceType
  sourceRef: string
  title: string
  notes?: string | null
  dueAt: string
  priority: SupportedTaskPriority
  estimatedHours: number
  metadata?: Record<string, unknown>
}) {
  const { data: existingTask, error: existingTaskError } = await db
    .from('tasks')
    .select('*')
    .eq('user_id', userId)
    .eq('source_type', sourceType)
    .eq('source_ref', sourceRef)
    .maybeSingle()

  if (existingTaskError) {
    throw new Error(existingTaskError.message)
  }

  if (existingTask) {
    const { data: updatedTask, error: updateError } = await db
      .from('tasks')
      .update({
        title,
        notes: notes ?? null,
        due_at: dueAt,
        priority,
        estimated_hours: estimatedHours,
        status: existingTask.status === 'completed' ? existingTask.status : existingTask.status ?? 'ready',
        study_plan_metadata: metadata ?? existingTask.study_plan_metadata ?? {},
        updated_at: new Date().toISOString(),
      })
      .eq('id', existingTask.id)
      .eq('user_id', userId)
      .select('*')
      .single()

    if (updateError || !updatedTask) {
      throw new Error(updateError?.message ?? 'Failed to update task')
    }

    return updatedTask
  }

  // The same assignment may already exist via another ingestion path (ICS vs
  // Canvas API use different source refs) — reuse it instead of inserting a twin.
  const due = new Date(dueAt)
  if (!Number.isNaN(due.getTime())) {
    const dayStart = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate()))
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000)
    const { data: sameDayTasks } = await db
      .from('tasks')
      .select('*')
      .eq('user_id', userId)
      .in('status', ['inbox', 'ready', 'scheduled', 'in_progress'])
      .gte('due_at', dayStart.toISOString())
      .lt('due_at', dayEnd.toISOString())

    const duplicate = findDuplicateActiveTask(sameDayTasks ?? [], { title, dueAt })
    if (duplicate) return duplicate
  }

  const { data: createdTask, error: insertError } = await db
    .from('tasks')
    .insert({
      user_id: userId,
      source_type: sourceType,
      source_ref: sourceRef,
      title,
      notes: notes ?? null,
      due_at: dueAt,
      priority,
      estimated_hours: estimatedHours,
      status: 'ready',
      study_plan_metadata: metadata ?? {},
    })
    .select('*')
    .single()

  if (insertError || !createdTask) {
    throw new Error(insertError?.message ?? 'Failed to create task')
  }

  return createdTask
}

export async function planStudyBlocksForTask({
  db,
  userId,
  taskId,
  force = false,
  now = new Date(),
  preferences = DEFAULT_PREFERENCES,
}: {
  db: any
  userId: string
  taskId: string
  force?: boolean
  now?: Date
  preferences?: StudyPreferences
}) {
  const { data: task, error: taskError } = await db
    .from('tasks')
    .select('*')
    .eq('id', taskId)
    .eq('user_id', userId)
    .single()

  if (taskError || !task) {
    throw new Error('Task not found')
  }

  if (!task.due_at) {
    return { task, blocks_created: 0, skipped: true, reason: 'missing_due_date' as const }
  }

  if (!force) {
    const { data: existingBlocks, error: existingBlocksError } = await db
      .from('task_blocks')
      .select('id')
      .eq('task_id', taskId)
      .eq('user_id', userId)
      .in('block_state', ['tentative', 'confirmed'])

    if (existingBlocksError) throw new Error(existingBlocksError.message)
    if ((existingBlocks ?? []).length > 0) {
      return { task, blocks_created: 0, skipped: true, reason: 'already_scheduled' as const }
    }
  }

  const estimatedHours = Number(task.estimated_hours ?? estimateStudyHours(task))
  const dueDate = new Date(task.due_at)
  if (Number.isNaN(dueDate.getTime())) {
    return { task, blocks_created: 0, skipped: true, reason: 'invalid_due_date' as const }
  }
  // Overdue within the grace window → generateStudyBlocks plans catch-up
  // blocks from now; beyond it the assignment is treated as expired.
  if (dueDate <= now && now.getTime() - dueDate.getTime() > OVERDUE_GRACE_DAYS * DAY_MS) {
    return { task, blocks_created: 0, skipped: true, reason: 'overdue_expired' as const }
  }

  const existingEvents = await loadBusyWindows({
    db,
    userId,
    taskId,
    dueAtIso: task.due_at,
    now,
  })

  const { data: settings, error: settingsError } = await db
    .from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
  if (settingsError) throw new Error(settingsError.message)

  const blocks = generateStudyBlocks({
    dueDate,
    estimatedHours,
    existingEvents,
    preferences,
    now,
    timezoneOffsetMinutes: getTimezoneOffsetMinutes(settings?.timezone ?? 'UTC', now),
  })

  for (const block of blocks) {
    await scheduleTaskBlock({
      db,
      userId,
      taskId,
      input: {
        start_time: block.start_time_iso,
        end_time: block.end_time_iso,
        tentative: true,
        idempotency_key: `study-plan:${taskId}:${block.start_time_iso}`,
      },
      options: {
        auditSource: 'lib/planning/studyTriggers.planStudyBlocksForTask',
        actorType: 'system',
        actorId: 'study-planner',
      },
    })
  }

  const studyPlanMetadata = {
    generated_at: now.toISOString(),
    blocks_created: blocks.length,
    estimated_hours: estimatedHours,
  }

  const { data: updatedTask } = await db
    .from('tasks')
    .update({
      estimated_hours: estimatedHours,
      study_plan_generated_at: now.toISOString(),
      study_plan_metadata: studyPlanMetadata,
      updated_at: new Date().toISOString(),
    })
    .eq('id', taskId)
    .eq('user_id', userId)
    .select('*')
    .single()

  return {
    task: updatedTask ?? task,
    blocks_created: blocks.length,
    skipped: false,
    reason: null,
  }
}

export async function autoPlanStudyBlocksForExternalAssignment({
  db,
  userId,
  normalizedEvent,
  externalEventId,
  now = new Date(),
}: {
  db: any
  userId: string
  normalizedEvent: {
    externalEventId: string
    title: string
    description: string | null
    endTime: string
    sourceMetadata?: Record<string, unknown>
  }
  externalEventId?: string
  now?: Date
}) {
  const estimatedHours = estimateStudyHours({
    title: normalizedEvent.title,
    notes: normalizedEvent.description,
    source_type: 'canvas_assignment',
    priority: 'medium',
  })

  const task = await upsertSourceTask({
    db,
    userId,
    sourceType: 'canvas_assignment',
    sourceRef: normalizedEvent.externalEventId,
    title: normalizedEvent.title,
    notes: normalizedEvent.description,
    dueAt: normalizedEvent.endTime,
    priority: /exam|midterm|final/i.test(normalizedEvent.title) ? 'high' : 'medium',
    estimatedHours,
    metadata: {
      source: 'canvas_sync',
      external_event_id: externalEventId ?? null,
      source_metadata: normalizedEvent.sourceMetadata ?? {},
    },
  })

  return planStudyBlocksForTask({
    db,
    userId,
    taskId: task.id,
    now,
  })
}

export async function autoPlanStudyBlocksForCalendarEvent({
  db,
  userId,
  eventId,
  title,
  description,
  startTime,
  now = new Date(),
}: {
  db: any
  userId: string
  eventId: string
  title: string
  description?: string | null
  startTime: string
  now?: Date
}) {
  const estimatedHours = estimateStudyHours({
    title,
    notes: description,
    source_type: 'calendar_event',
    priority: /exam|midterm|final/i.test(title) ? 'high' : 'medium',
  })

  const task = await upsertSourceTask({
    db,
    userId,
    sourceType: 'calendar_event',
    sourceRef: eventId,
    title,
    notes: description,
    dueAt: startTime,
    priority: /exam|midterm|final/i.test(title) ? 'high' : 'medium',
    estimatedHours,
    metadata: {
      source: 'calendar_event',
      user_event_id: eventId,
    },
  })

  return planStudyBlocksForTask({
    db,
    userId,
    taskId: task.id,
    now,
  })
}
