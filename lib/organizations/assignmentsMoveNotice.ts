/**
 * ORG-006 / D7: when an assigned event is moved by someone other than the
 * person who assigned it, that assigner gets ONE in-app notice naming who
 * moved it and the new time. No push, email or SMS.
 *
 * Best-effort by contract: this never throws and never fails the move. When
 * the event has no assignments it costs one indexed lookup on
 * event_assignments(event_id) (the UNIQUE (event_id, assignee_user_id, role)
 * index) and nothing else.
 */

import { createAdminClient } from '@/lib/supabase/admin'
import { displayName, formatEventTime, userTimezone, type OrgDb } from './assignmentsAccess'
import { moveNoticeText, queueOrgNotice } from './assignmentsNotify'

type EventTimes = { start_time: string; end_time: string }

export type MovedEvent = EventTimes & {
  id: string
  title?: string | null
  version?: number | null
}

export function eventTimesChanged(previous: EventTimes, next: EventTimes): boolean {
  const same = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime()
  return !same(previous.start_time, next.start_time) || !same(previous.end_time, next.end_time)
}

export async function noticeAssignedEventMove(
  input: { previous: EventTimes; updated: MovedEvent; movedBy: string },
  deps: { db?: OrgDb } = {},
): Promise<{ queued: number; error?: string }> {
  try {
    if (!eventTimesChanged(input.previous, input.updated)) return { queued: 0 }
    const db = deps.db ?? createAdminClient()
    const { data, error } = await db
      .from('event_assignments')
      .select('id,assigned_by')
      .eq('event_id', input.updated.id)
    if (error) return { queued: 0, error: error.message }
    const rows = (data ?? []) as { id: string; assigned_by: string | null }[]
    if (rows.length === 0) return { queued: 0 }

    // One notice per assigner, however many assignments they made on the event.
    const byAssigner = new Map<string, string>()
    for (const row of rows) {
      if (row.assigned_by && row.assigned_by !== input.movedBy && !byAssigner.has(row.assigned_by)) {
        byAssigner.set(row.assigned_by, row.id)
      }
    }
    if (byAssigner.size === 0) return { queued: 0 }

    const moverName = await displayName(db, input.movedBy, 'Someone')
    // Version (or the new times) keys the move, so a retried PATCH or a
    // repeated delivery queues nothing new.
    const moveKey = input.updated.version != null
      ? `v${input.updated.version}`
      : `${new Date(input.updated.start_time).getTime()}-${new Date(input.updated.end_time).getTime()}`
    let queued = 0
    for (const [assignerId, assignmentId] of byAssigner) {
      const timezone = await userTimezone(db, assignerId)
      const text = moveNoticeText({
        moverName,
        eventTitle: input.updated.title || 'An assigned event',
        when: formatEventTime(input.updated.start_time, input.updated.end_time, timezone),
      })
      queued += await queueOrgNotice(db, {
        userId: assignerId,
        entityType: 'event_assignment',
        entityId: assignmentId,
        title: text.title,
        body: text.body,
        payload: {
          kind: 'event_assignment_moved',
          event_id: input.updated.id,
          assignment_id: assignmentId,
          moved_by: input.movedBy,
          start_time: input.updated.start_time,
          end_time: input.updated.end_time,
        },
        idempotencyKey: `assignment-moved:${input.updated.id}:${moveKey}:${assignerId}`,
        channels: ['in_app'],
      })
    }
    return { queued }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[organizations.assignments.moveNotice]', { eventId: input.updated?.id, error: message })
    return { queued: 0, error: message }
  }
}
