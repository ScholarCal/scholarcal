import type { SupabaseClient } from '@supabase/supabase-js'
import { clipFreeWindows, findFreeWindows, type FreeWindow } from '@/lib/scheduling/freeWindows'
import { queryMemory, type MemoryRecord } from '@/lib/memory/rag'
import { resolveSchedulingPreferences } from '@/lib/scheduling/schedulingPreferences'

export type PlanningTask = {
  id: string
  title: string
  due_at: string | null
  priority: 'low' | 'medium' | 'high'
  status: string
  estimated_hours: number | null
  source_type: string | null
}

export type AccessibleCalendarSummary = {
  id: string
  name: string
  role: 'owner' | 'editor' | 'viewer'
}

export type WorkingHoursView = {
  /** Local hour free windows open. */
  day_start_hour: number
  /** Local hour free windows close; values above 24 run past midnight (25 = 1am). */
  day_end_hour: number
  /** request = day_start/day_end params; settings = user_settings working hours; default = 9–21. */
  source: 'request' | 'settings' | 'default'
}

export type PlanningContextView = {
  timezone: string
  range: { start: string; end: string }
  free_windows: FreeWindow[]
  working_hours: WorkingHoursView
  urgent_tasks: PlanningTask[]
  upcoming_tasks: PlanningTask[]
  calendars: AccessibleCalendarSummary[]
  preferences: Array<Pick<MemoryRecord, 'content' | 'category' | 'similarity'>>
}

export interface PersonalMemoryReader {
  find(userId: string, query: string): Promise<MemoryRecord[]>
}

class SupabaseMemoryReader implements PersonalMemoryReader {
  constructor(private readonly db: SupabaseClient) {}

  find(userId: string, query: string) {
    return queryMemory(this.db, userId, query, {
      topK: 5,
      categories: ['preference', 'schedule_habit', 'study_pattern'],
    })
  }
}

type ContextOptions = {
  start: Date
  end: Date
  query?: string
  now?: Date
  /** Explicit per-request window; overrides the owner's saved working hours. */
  dayStartHour?: number
  dayEndHour?: number
}

type SettingsResult = { data: Record<string, unknown> | null; error: { message: string; code?: string } | null }

/**
 * PROTECTED SURFACE — keep planning context owner-scoped and redacted.
 * Invariant: relational deadlines/busy time are authoritative and semantic memory only ranks valid options.
 * Governing requirements: PLN-001..003, MEM-001..002 (docs/spec/agent-planning-integrations.md)
 * Regression tests: lib/planning/personalContext.test.ts, lib/memory/rag.test.ts
 * If behavior must change: follow docs/spec/MASTER_SPEC.md §11.
 */
export class PersonalPlanningContextService {
  private readonly memory: PersonalMemoryReader

  constructor(
    private readonly db: SupabaseClient,
    memory?: PersonalMemoryReader,
  ) {
    this.memory = memory ?? new SupabaseMemoryReader(db)
  }

  /**
   * Working-hour columns are additive; an environment without them must still
   * serve context (timezone only, default window) rather than fail closed.
   */
  private async loadSettings(userId: string): Promise<SettingsResult> {
    const db = this.db as any
    const full: SettingsResult = await db.from('user_settings')
      .select('timezone,day_start_hour,day_end_hour')
      .eq('user_id', userId)
      .maybeSingle()
    if (!full?.error || full.error.code !== '42703') return full
    return db.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
  }

  async load(userId: string, options: ContextOptions): Promise<PlanningContextView> {
    const now = options.now ?? new Date()
    const start = options.start.toISOString()
    const end = options.end.toISOString()

    const [settingsResult, eventsResult, tasksResult, ownedResult, memberResult, memories] = await Promise.all([
      this.loadSettings(userId),
      (this.db as any).from('user_events')
        .select('start_time,end_time,all_day')
        .eq('user_id', userId)
        .lt('start_time', end)
        .gt('end_time', start)
        .not('status', 'in', '(canceled,completed)'),
      (this.db as any).from('tasks')
        .select('id,title,due_at,priority,status,estimated_hours,source_type')
        .eq('user_id', userId)
        .in('status', ['inbox', 'ready', 'scheduled', 'in_progress'])
        .or(`due_at.is.null,due_at.lte.${end}`)
        .order('due_at', { ascending: true, nullsFirst: false })
        .limit(100),
      (this.db as any).from('shared_calendars').select('id,name').eq('owner_id', userId),
      (this.db as any).from('shared_calendar_members')
        .select('role,accepted_at,shared_calendars(id,name)')
        .eq('user_id', userId)
        .not('accepted_at', 'is', null),
      this.memory.find(userId, options.query ?? 'calendar scheduling preferences').catch((): MemoryRecord[] => []),
    ])

    for (const [surface, result] of [
      ['settings', settingsResult],
      ['events', eventsResult],
      ['tasks', tasksResult],
      ['owned calendars', ownedResult],
      ['calendar memberships', memberResult],
    ] as const) {
      if (result?.error) throw new Error(`Unable to load ${surface}: ${result.error.message}`)
    }

    const timezone = typeof settingsResult.data?.timezone === 'string' && settingsResult.data.timezone
      ? settingsResult.data.timezone
      : 'UTC'
    const workingHours = resolveWorkingHours(settingsResult.data, options)
    const planningStart = new Date(Math.max(now.getTime(), options.start.getTime()))
    const totalDays = Math.max(1, Math.ceil((options.end.getTime() - planningStart.getTime()) / 86_400_000) + 1)
    // Busy events were read only for [start, end): an overnight window
    // (day_end_hour > 24) can run past `end`, so clip every window to the
    // checked range rather than advertise unchecked time as free.
    const freeWindows = clipFreeWindows(findFreeWindows(eventsResult.data ?? [], {
      timezone,
      now: planningStart,
      daysAhead: Math.min(totalDays, 31),
      maxWindows: 100,
      dayStartHour: workingHours.day_start_hour,
      dayEndHour: workingHours.day_end_hour,
    }), { start: options.start, end: options.end }, timezone)

    const tasks = (tasksResult.data ?? []) as PlanningTask[]
    const localDayFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
    })
    const localToday = localDayFormatter.format(now)
    const urgentTasks = tasks.filter((task) => {
      if (!task.due_at) return false
      const due = new Date(task.due_at)
      return Number.isFinite(due.getTime()) && localDayFormatter.format(due) <= localToday
    })

    const calendars = new Map<string, AccessibleCalendarSummary>()
    for (const calendar of ownedResult.data ?? []) {
      calendars.set(calendar.id, { id: calendar.id, name: calendar.name, role: 'owner' })
    }
    for (const membership of memberResult.data ?? []) {
      const calendar = membership.shared_calendars
      if (!calendar?.id || calendars.has(calendar.id)) continue
      calendars.set(calendar.id, {
        id: calendar.id,
        name: calendar.name,
        role: membership.role as AccessibleCalendarSummary['role'],
      })
    }

    return {
      timezone,
      range: { start, end },
      free_windows: freeWindows,
      working_hours: workingHours,
      urgent_tasks: urgentTasks,
      upcoming_tasks: tasks,
      calendars: Array.from(calendars.values()),
      preferences: (memories as MemoryRecord[]).map(({ content, category, similarity }) => ({ content, category, similarity })),
    }
  }
}

function resolveWorkingHours(settings: Record<string, unknown> | null | undefined, options: ContextOptions): WorkingHoursView {
  if (options.dayStartHour !== undefined || options.dayEndHour !== undefined) {
    const fallback = resolveSchedulingPreferences(settings ?? null)
    return {
      day_start_hour: options.dayStartHour ?? fallback.dayStartHour,
      day_end_hour: options.dayEndHour ?? fallback.dayEndHour,
      source: 'request',
    }
  }
  const hasSavedHours = typeof settings?.day_start_hour === 'number' || typeof settings?.day_end_hour === 'number'
  const preferences = resolveSchedulingPreferences(settings as never)
  return {
    day_start_hour: preferences.dayStartHour,
    day_end_hour: preferences.dayEndHour,
    source: hasSavedHours ? 'settings' : 'default',
  }
}
