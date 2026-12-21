import { NextResponse } from 'next/server'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  generateAssignmentSuggestions,
  type AssignmentTask,
} from '@/lib/study/assignmentSuggestions'
import { OVERDUE_GRACE_DAYS } from '@/lib/planning/studyTriggers'

export const dynamic = 'force-dynamic'

type CanvasPlanningTask = AssignmentTask & {
  study_plan_metadata?: Record<string, unknown> | null
}

function boundedInteger(raw: string | null, fallback: number, min: number, max: number) {
  const parsed = Number.parseInt(raw ?? '', 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(Math.max(parsed, min), max)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function timezoneOffsetMinutes(timezone: string, at: Date): number {
  try {
    const offsetPart = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'longOffset',
    }).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value
    if (!offsetPart || offsetPart === 'GMT') return 0
    const match = offsetPart.match(/^GMT([+-])(\d{2}):?(\d{2})$/)
    if (!match) return 0
    const minutes = Number(match[2]) * 60 + Number(match[3])
    return match[1] === '+' ? -minutes : minutes
  } catch {
    return 0
  }
}

function estimateAssumption(task: CanvasPlanningTask): string {
  const metadata = asRecord(task.study_plan_metadata)
  const estimate = asRecord(metadata.canvas_estimate)
  const rationale = typeof estimate.rationale === 'string'
    ? estimate.rationale
    : 'ScholarCal used a deterministic Canvas assignment default.'
  const hours = task.estimated_hours === null || task.estimated_hours === undefined
    ? Number.NaN
    : Number(task.estimated_hours)
  const hoursLabel = Number.isFinite(hours) ? `${hours} hours` : 'the default effort'
  return `Estimated effort: ${hoursLabel}. ${rationale}`
}

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  }

  const { supabase, user } = auth
  const url = new URL(request.url)
  const daysAhead = boundedInteger(url.searchParams.get('days_ahead'), 14, 1, 60)
  const maxBlocks = boundedInteger(url.searchParams.get('max_blocks'), 5, 1, 12)
  const now = new Date()
  const windowStart = new Date(now.getTime() - OVERDUE_GRACE_DAYS * 24 * 60 * 60 * 1000)
  const windowEnd = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000)

  const [settingsResult, tasksResult, userEventsResult, externalEventsResult] = await Promise.all([
    (supabase as any)
      .from('user_settings')
      .select('timezone')
      .eq('user_id', user.id)
      .maybeSingle(),
    (supabase as any)
      .from('tasks')
      .select('id,title,due_at,estimated_hours,status,notes,priority,source_type,study_plan_metadata')
      .eq('user_id', user.id)
      .eq('source_type', 'canvas_assignment')
      .in('status', ['inbox', 'ready', 'in_progress'])
      .gte('due_at', windowStart.toISOString())
      .lte('due_at', windowEnd.toISOString()),
    (supabase as any)
      .from('user_events')
      .select('start_time,end_time')
      .eq('user_id', user.id)
      .in('status', ['confirmed', 'scheduled', 'tentative', 'locked'])
      .gte('end_time', now.toISOString())
      .lte('start_time', windowEnd.toISOString()),
    (supabase as any)
      .from('external_events')
      .select('start_time,end_time')
      .eq('user_id', user.id)
      .eq('is_stale', false)
      .gte('end_time', now.toISOString())
      .lte('start_time', windowEnd.toISOString()),
  ])

  const queryError = tasksResult.error ?? userEventsResult.error ?? externalEventsResult.error
  if (queryError) {
    return NextResponse.json(
      { error: 'Failed to load Canvas study proposals', detail: queryError.message },
      { status: 500 },
    )
  }

  const tasks = (tasksResult.data ?? []) as CanvasPlanningTask[]
  const busyEvents = [
    ...(userEventsResult.data ?? []),
    ...(externalEventsResult.data ?? []),
  ] as Array<{ start_time: string; end_time: string }>
  const suggestions = generateAssignmentSuggestions(
    tasks,
    busyEvents,
    {
      maxBlocks,
      timezoneOffsetMinutes: timezoneOffsetMinutes(
        typeof settingsResult.data?.timezone === 'string'
          ? settingsResult.data.timezone
          : 'UTC',
        now,
      ),
    },
    now,
  )
  const taskById = new Map(tasks.map((task) => [task.id, task]))
  const blocks = suggestions.map((suggestion) => {
    const task = taskById.get(suggestion.task_id)
    const assumption = task
      ? estimateAssumption(task)
      : 'Estimated effort uses ScholarCal’s deterministic Canvas assignment default.'
    return {
      task_id: suggestion.task_id,
      title: `Study: ${suggestion.task_title}`,
      start_time_iso: suggestion.start_time,
      end_time_iso: suggestion.end_time,
      description: `${suggestion.reason}. ${assumption}`,
      estimated_hours: task?.estimated_hours ?? null,
      estimate_assumption: assumption,
      due_at: suggestion.due_at,
      urgency: suggestion.urgency,
    }
  })

  const assistantMessage = blocks.length === 0
    ? 'I found no unscheduled Canvas study blocks in the current planning window.'
    : `I found ${blocks.length} study block${blocks.length === 1 ? '' : 's'} before your Canvas deadlines. Nothing has been added to your calendar; review and confirm each block.`

  return NextResponse.json({
    stage: 'proposed_multi',
    assistant_message: assistantMessage,
    blocks,
    assignments: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      due_at: task.due_at,
      estimated_hours: task.estimated_hours ?? null,
      estimate_assumption: estimateAssumption(task),
    })),
  })
}
