import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import {
  checkLiveAvailability,
  overlapsRequestedWindow,
  type AvailabilityProviderStatus,
} from '@/lib/scheduling/liveAvailability'
import { resolveWritableCalendarDestination } from '@/lib/sharedCalendars/destination'
import { getTimezoneOffsetString } from '@/lib/utils/timezone'

export type BatchProposalStep = {
  id: string
  action: string
  params: Record<string, unknown> | null
}

export type BatchWindow = {
  stepId: string
  title: string
  start: Date
  end: Date
  allDay: boolean
  timezone: string
}

export type BatchConflict = Record<string, unknown> & {
  provider: string
  kind?: 'calendly' | 'external'
}

export type BatchConflictCheck =
  | { status: 'invalid' }
  | { status: 'local_unverified' }
  | {
    status: 'checked'
    busy?: Array<{ start: number; end: number }>
    windows: BatchWindow[]
    conflicts: BatchConflict[]
    unverifiedProviders: AvailabilityProviderStatus[]
  }

function nextCalendarDate(date: string): string {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + 1)
  return value.toISOString().slice(0, 10)
}

export function batchStepWindow(step: BatchProposalStep): BatchWindow | null {
  const params = step.params ?? {}
  const title = typeof params.title === 'string' ? params.title : 'Calendar item'
  const date = typeof params.date === 'string' ? params.date : null
  const endDate = typeof params.end_date === 'string' ? params.end_date : date
  const timezone = typeof params.timezone === 'string' ? params.timezone : 'UTC'
  const allDay = params.all_day === true
  const startTime = allDay ? '00:00' : typeof params.start_time === 'string' ? params.start_time : null
  const endTime = allDay ? '00:00' : typeof params.end_time === 'string' ? params.end_time : null
  if (!date || !endDate || !startTime || !endTime || endDate < date) return null

  const exclusiveEndDate = allDay ? nextCalendarDate(endDate) : endDate
  const startOffset = timezone === 'UTC' ? 'Z' : getTimezoneOffsetString(date, startTime, timezone)
  const endOffset = timezone === 'UTC' ? 'Z' : getTimezoneOffsetString(exclusiveEndDate, endTime, timezone)
  const start = new Date(`${date}T${startTime}:00${startOffset}`)
  const end = new Date(`${exclusiveEndDate}T${endTime}:00${endOffset}`)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) return null

  return { stepId: step.id, title, start, end, allDay, timezone }
}

/**
 * Checks every proposed timed item of a batch against the rest of the batch,
 * the owner's ScholarCal events, and live provider availability. The same
 * check runs when the preview is built and again when the owner confirms it,
 * so a preview never calls a busy time "open".
 */
export async function findBatchProposalConflicts(
  supabase: SupabaseClient<Database>,
  userId: string,
  steps: BatchProposalStep[],
  searchDays = 0,
): Promise<BatchConflictCheck> {
  const busy: Array<{ start: number; end: number }> = []
  const conflicts: BatchConflict[] = []
  const unverifiedProviders: AvailabilityProviderStatus[] = []
  const windows: BatchWindow[] = []
  for (const step of steps) {
    if (step.action !== 'create_event') continue
    const window = batchStepWindow(step)
    if (!window) return { status: 'invalid' }
    windows.push(window)
  }

  const timedWindows = windows.filter((window) => !window.allDay)

  for (let i = 0; i < timedWindows.length; i++) {
    const window = timedWindows[i]
    for (let j = 0; j < i; j++) {
      const earlier = timedWindows[j]
      if (earlier.start < window.end && earlier.end > window.start) {
        conflicts.push({
          provider: 'proposal',
          proposed_step_id: window.stepId,
          proposed_title: window.title,
          conflicting_step_id: earlier.stepId,
          conflicting_title: earlier.title,
          start: window.start.toISOString(),
          end: window.end.toISOString(),
        })
      }
    }
  }

  // A single query/live-check spanning every proposed window instead of
  // one per event — Google/Microsoft/CalDAV freeBusy and the local
  // user_events lookup already return every busy interval within a
  // window, so one wider range plus a per-event overlap filter is
  // equivalent to N separate window-scoped round trips, without the
  // N-fold external-API latency (and N-fold exposure to a single
  // transient provider failure sinking the whole batch confirmation).
  if (timedWindows.length > 0) {
    const rangeStart = new Date(Math.min(...timedWindows.map((window) => window.start.getTime())))
    const rangeEnd = new Date(Math.max(...timedWindows.map((window) => window.end.getTime())) + searchDays * 86400000)

    // Shared rows may belong to a teammate. Check permission again here
    // because confirmation can happen after membership has changed.
    const destinations = new Map(steps.map(step => [step.id, step.params?.shared_calendar_id]))
    const shared = new Map<string, Array<{ start_time: string; end_time: string }>>()
    for (const id of new Set(destinations.values())) {
      if (typeof id !== 'string' || !id) continue
      const access = await resolveWritableCalendarDestination(supabase, userId, id)
      if (!access.ok || access.destination.sharedCalendarId !== id) return { status: 'local_unverified' }
      const { data, error } = await (supabase as any).from('user_events')
        .select('id,title,start_time,end_time,status,all_day')
        .eq('shared_calendar_id', id)
        .in('status', ['proposed', 'tentative', 'confirmed', 'scheduled'])
        .or('all_day.is.null,all_day.eq.false')
        .lt('start_time', rangeEnd.toISOString()).gt('end_time', rangeStart.toISOString())
      if (error) return { status: 'local_unverified' }
      shared.set(id, data ?? [])
    }
    const { data: localConflictRows, error: localConflictError } = await (supabase as any)
      .from('user_events')
      .select('id,title,start_time,end_time,status,all_day')
      .eq('user_id', userId)
      .in('status', ['proposed', 'tentative', 'confirmed', 'scheduled'])
      .or('all_day.is.null,all_day.eq.false')
      .lt('start_time', rangeEnd.toISOString())
      .gt('end_time', rangeStart.toISOString())
    if (localConflictError) return { status: 'local_unverified' }

    for (const window of timedWindows) {
      const rows = [...(localConflictRows ?? []), ...(shared.get(String(destinations.get(window.stepId))) ?? [])]
      conflicts.push(...rows.filter((row, i) => !row.id || rows.findIndex(other => other.id === row.id) === i)
        .filter((row: { start_time: string; end_time: string }) => overlapsRequestedWindow(
          { start: row.start_time, end: row.end_time },
          { start: window.start, end: window.end },
        ))
        .map((conflict: Record<string, unknown>) => ({
          ...conflict,
          provider: 'local',
          proposed_title: window.title,
          proposed_step_id: window.stepId,
        })))
    }

    const availability = await checkLiveAvailability(supabase, userId, {
      start: rangeStart,
      end: rangeEnd,
    })
    if (searchDays) {
      for (const row of [...(localConflictRows ?? []), ...Array.from(shared.values()).flat()]) {
        busy.push({ start: Date.parse(row.start_time), end: Date.parse(row.end_time) })
      }
      for (const row of availability.conflicts) busy.push({ start: Date.parse(row.start), end: Date.parse(row.end) })
    }
    if (!availability.verified) {
      unverifiedProviders.push(...availability.providers.filter((provider) => provider.state === 'failed'))
    }
    for (const window of timedWindows) {
      conflicts.push(...availability.conflicts
        .filter((conflict) => overlapsRequestedWindow(conflict, { start: window.start, end: window.end }))
        .map((conflict) => ({
          ...conflict,
          proposed_title: window.title,
          proposed_step_id: window.stepId,
        })))
    }
  }

  return { status: 'checked', ...(searchDays ? { busy } : {}), windows, conflicts, unverifiedProviders }
}

const PROVIDER_LABELS: Record<string, string> = {
  google: 'Google Calendar',
  microsoft: 'Microsoft Outlook',
  caldav: 'CalDAV',
}

function formatInZone(value: Date, timezone: string, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timezone, ...options }).format(value)
  } catch {
    return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(value)
  }
}

function timeRange(start: Date, end: Date, timezone: string): string {
  const clock = { hour: 'numeric', minute: '2-digit' } as const
  return `${formatInZone(start, timezone, clock)}–${formatInZone(end, timezone, clock)}`
}

function conflictInterval(conflict: BatchConflict): { start: Date; end: Date } | null {
  const start = new Date(String(conflict.start_time ?? conflict.start ?? ''))
  const end = new Date(String(conflict.end_time ?? conflict.end ?? ''))
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null
  return { start, end }
}

function conflictLabel(conflict: BatchConflict, timezone: string): string {
  if (conflict.provider === 'proposal') {
    const title = typeof conflict.conflicting_title === 'string' ? conflict.conflicting_title : 'another item'
    return `“${title}” from this same request`
  }
  const interval = conflictInterval(conflict)
  const when = interval ? ` (${timeRange(interval.start, interval.end, timezone)})` : ''
  // Calendly event names can contain customer details; name the source only.
  if (conflict.provider === 'calendly') {
    return `${conflict.kind === 'calendly' ? 'a Calendly booking' : 'a time blocked in your Calendly availability'}${when}`
  }
  if (typeof conflict.title === 'string' && conflict.title.trim()) {
    return `“${conflict.title.trim()}”${when}`
  }
  const provider = PROVIDER_LABELS[conflict.provider]
  return `a busy time${provider ? ` on ${provider}` : ''}${when}`
}

/**
 * One sentence per conflicting proposed item, naming the item, its time, and
 * what it overlaps — e.g. “Pedagogy Session” (Monday, October 19, 2:30–3:20 PM)
 * overlaps “Methods of Calculus” (3:00–3:50 PM).
 */
export function describeBatchConflicts(conflicts: BatchConflict[], windows: BatchWindow[]): string {
  const byStep = new Map<string, Set<string>>()
  const order: string[] = []
  for (const conflict of conflicts) {
    const stepId = String(conflict.proposed_step_id ?? '')
    const window = windows.find((candidate) => candidate.stepId === stepId)
    const label = conflictLabel(conflict, window?.timezone ?? 'UTC')
    if (!byStep.has(stepId)) {
      byStep.set(stepId, new Set())
      order.push(stepId)
    }
    // Duplicate rows (e.g. a course imported twice) should read as one clash.
    byStep.get(stepId)!.add(label)
  }

  return order.map((stepId) => {
    const window = windows.find((candidate) => candidate.stepId === stepId)
    const labels = [...byStep.get(stepId)!]
    const overlapped = labels.length <= 2
      ? labels.join(' and ')
      : `${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}`
    if (!window) return `A proposed item overlaps ${overlapped}.`
    const day = formatInZone(window.start, window.timezone, { weekday: 'long', month: 'long', day: 'numeric' })
    const when = window.allDay ? `${day}, all day` : `${day}, ${timeRange(window.start, window.end, window.timezone)}`
    return `“${window.title}” (${when}) overlaps ${overlapped}.`
  }).join(' ')
}
