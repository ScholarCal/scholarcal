/**
 * Task expiration and source-driven cancellation.
 *
 * Tasks whose due date is more than OVERDUE_GRACE_DAYS in the past — or whose
 * source event disappeared from its feed — transition to 'canceled' with the
 * same cascade the complete route uses (active task_blocks and their
 * user_events follow). Cancellation is preferred over per-query filtering so
 * every consumer (sidebar inbox, study planning, unified views) heals at once.
 *
 * Completed and already-canceled tasks are never modified, and every
 * transition writes an audit row for post-hoc recovery.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { OVERDUE_GRACE_DAYS } from '@/lib/planning/studyTriggers'

export const ACTIVE_TASK_STATUSES = ['inbox', 'ready', 'scheduled', 'in_progress'] as const

const DAY_MS = 24 * 60 * 60 * 1000

export function taskExpirationCutoff(now: Date, graceDays: number = OVERDUE_GRACE_DAYS): Date {
  return new Date(now.getTime() - graceDays * DAY_MS)
}

export function isTaskExpired(
  task: { due_at: string | null; status?: string | null },
  now: Date,
  graceDays: number = OVERDUE_GRACE_DAYS,
): boolean {
  if (!task.due_at) return false
  if (!ACTIVE_TASK_STATUSES.includes((task.status ?? '') as (typeof ACTIVE_TASK_STATUSES)[number])) {
    return false
  }
  const due = new Date(task.due_at)
  if (Number.isNaN(due.getTime())) return false
  return due.getTime() < taskExpirationCutoff(now, graceDays).getTime()
}

async function cancelTaskIds(
  db: SupabaseClient,
  userId: string,
  taskIds: string[],
  eventType: string,
  auditPayload: Record<string, unknown>,
): Promise<void> {
  const nowIso = new Date().toISOString()

  const { error: taskError } = await (db as any)
    .from('tasks')
    .update({ status: 'canceled', updated_at: nowIso })
    .in('id', taskIds)
    .eq('user_id', userId)
  if (taskError) throw new Error(taskError.message)

  // Cascade: active blocks and their calendar events follow the task
  // (mirrors app/api/tasks/[id]/complete cascade shape).
  const { data: activeBlocks, error: blocksError } = await (db as any)
    .from('task_blocks')
    .select('id, user_event_id')
    .in('task_id', taskIds)
    .eq('user_id', userId)
    .in('block_state', ['tentative', 'confirmed'])
  if (blocksError) throw new Error(blocksError.message)

  if (activeBlocks && activeBlocks.length > 0) {
    const blockIds = activeBlocks.map((b: { id: string }) => b.id)
    const eventIds = activeBlocks
      .map((b: { user_event_id: string | null }) => b.user_event_id)
      .filter((id: string | null): id is string => id != null)

    await (db as any)
      .from('task_blocks')
      .update({ block_state: 'canceled', updated_at: nowIso })
      .in('id', blockIds)
      .eq('user_id', userId)

    if (eventIds.length > 0) {
      await (db as any)
        .from('user_events')
        .update({ status: 'canceled' })
        .in('id', eventIds)
        .eq('user_id', userId)
    }
  }

  for (const taskId of taskIds) {
    await (db as any).from('audit_events').insert({
      user_id: userId,
      entity_type: 'task',
      entity_id: taskId,
      event_type: eventType,
      actor_type: 'system',
      actor_id: userId,
      payload: { event_type: eventType, ...auditPayload },
    })
  }
}

/**
 * Cancel active tasks whose due date is beyond the grace window.
 * Idempotent and cheap when nothing qualifies — safe to run lazily on reads.
 */
export async function expireStaleTasks(input: {
  db: SupabaseClient
  userId: string
  now?: Date
  graceDays?: number
}): Promise<{ expired: number }> {
  const now = input.now ?? new Date()
  const cutoffIso = taskExpirationCutoff(now, input.graceDays).toISOString()

  const { data: expiredTasks, error } = await (input.db as any)
    .from('tasks')
    .select('id')
    .eq('user_id', input.userId)
    .in('status', [...ACTIVE_TASK_STATUSES])
    .not('due_at', 'is', null)
    .lt('due_at', cutoffIso)
  if (error) throw new Error(error.message)

  const taskIds = (expiredTasks ?? []).map((t: { id: string }) => t.id)
  if (taskIds.length === 0) return { expired: 0 }

  await cancelTaskIds(input.db, input.userId, taskIds, 'TASK_EXPIRED', {
    reason: 'due date beyond grace window',
    cutoff: cutoffIso,
  })

  return { expired: taskIds.length }
}

/**
 * Cancel active tasks whose source rows (user_events for ICS, external_events
 * for Canvas API) have gone stale — the assignment left the feed.
 */
export async function cancelTasksForSource(input: {
  db: SupabaseClient
  userId: string
  sourceType: string
  sourceRefs: string[]
}): Promise<{ canceled: number }> {
  if (input.sourceRefs.length === 0) return { canceled: 0 }

  const { data: tasks, error } = await (input.db as any)
    .from('tasks')
    .select('id')
    .eq('user_id', input.userId)
    .eq('source_type', input.sourceType)
    .in('source_ref', input.sourceRefs)
    .in('status', [...ACTIVE_TASK_STATUSES])
  if (error) throw new Error(error.message)

  const taskIds = (tasks ?? []).map((t: { id: string }) => t.id)
  if (taskIds.length === 0) return { canceled: 0 }

  await cancelTaskIds(input.db, input.userId, taskIds, 'TASK_SOURCE_STALE', {
    reason: 'source event no longer present',
    source_type: input.sourceType,
  })

  return { canceled: taskIds.length }
}
