/**
 * Assignment-aware study suggestions.
 *
 * Ranks open tasks (Canvas assignments, manual tasks) by urgency — overdue
 * first, then nearest due date — and proposes concrete study blocks for each
 * via the deterministic studyPlanner. Pure: no I/O, injected `now`.
 */

import {
  DEFAULT_PREFERENCES,
  generateStudyBlocks,
  type StudyPreferences,
} from '@/lib/planning/studyPlanner'
import { estimateStudyHours } from '@/lib/planning/studyTriggers'
import type { CalendarEvent } from './suggestions'

export type AssignmentTask = {
  id: string
  title: string
  due_at: string | null
  estimated_hours?: number | null
  status?: string | null
  notes?: string | null
  priority?: 'low' | 'medium' | 'high' | null
  source_type?: 'manual' | 'canvas_assignment' | 'calendar_event' | null
}

export type AssignmentUrgency = 'overdue' | 'due_soon' | 'upcoming'

export type ProposedAssignmentBlock = {
  task_id: string
  task_title: string
  due_at: string
  urgency: AssignmentUrgency
  start_time: string // ISO datetime
  end_time: string   // ISO datetime
  reason: string
}

export type AssignmentSuggestionSettings = {
  /** Max total blocks across all tasks (default 5) */
  maxBlocks?: number
  preferences?: StudyPreferences
  /** Same sign as Date.getTimezoneOffset(): positive west of UTC. */
  timezoneOffsetMinutes?: number
}

const CLOSED_STATUSES = new Set(['completed', 'cancelled', 'canceled', 'done', 'archived'])
const DUE_SOON_MS = 48 * 60 * 60 * 1000

function urgencyFor(dueDate: Date, now: Date): AssignmentUrgency {
  if (dueDate.getTime() <= now.getTime()) return 'overdue'
  if (dueDate.getTime() - now.getTime() <= DUE_SOON_MS) return 'due_soon'
  return 'upcoming'
}

function rankTasks(tasks: Array<AssignmentTask & { dueDate: Date }>, now: Date) {
  const overdue = tasks
    .filter((t) => t.dueDate.getTime() <= now.getTime())
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime()) // most overdue first
  const upcoming = tasks
    .filter((t) => t.dueDate.getTime() > now.getTime())
    .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime()) // nearest due first
  return [...overdue, ...upcoming]
}

export function generateAssignmentSuggestions(
  tasks: AssignmentTask[],
  events: CalendarEvent[],
  settings: AssignmentSuggestionSettings = {},
  now: Date = new Date(),
): ProposedAssignmentBlock[] {
  const maxBlocks = settings.maxBlocks ?? 5
  const preferences = settings.preferences ?? DEFAULT_PREFERENCES

  const open = tasks
    .filter((t) => !CLOSED_STATUSES.has((t.status ?? '').toLowerCase()))
    .filter((t) => t.due_at != null)
    .map((t) => ({ ...t, dueDate: new Date(t.due_at as string) }))
    .filter((t) => !Number.isNaN(t.dueDate.getTime()))

  const ranked = rankTasks(open, now)

  const blocks: ProposedAssignmentBlock[] = []
  // Earlier proposals count as busy time so blocks never overlap each other.
  const busy: CalendarEvent[] = [...events]

  for (const task of ranked) {
    if (blocks.length >= maxBlocks) break

    const estimatedHours = Number(
      task.estimated_hours ??
        estimateStudyHours({
          title: task.title,
          notes: task.notes,
          priority: task.priority,
          source_type: task.source_type,
        }),
    )

    const proposed = generateStudyBlocks({
      dueDate: task.dueDate,
      estimatedHours,
      existingEvents: busy,
      preferences,
      timezoneOffsetMinutes: settings.timezoneOffsetMinutes,
      now,
    })

    const urgency = urgencyFor(task.dueDate, now)
    const reason =
      urgency === 'overdue'
        ? `${task.title} was due ${task.dueDate.toDateString()} — catch up now`
        : `${task.title} is due ${task.dueDate.toDateString()}`

    for (const block of proposed) {
      if (blocks.length >= maxBlocks) break
      blocks.push({
        task_id: task.id,
        task_title: task.title,
        due_at: task.dueDate.toISOString(),
        urgency,
        start_time: block.start_time_iso,
        end_time: block.end_time_iso,
        reason,
      })
      busy.push({ start_time: block.start_time_iso, end_time: block.end_time_iso })
    }
  }

  return blocks
}
