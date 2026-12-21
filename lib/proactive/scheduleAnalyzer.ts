/**
 * Schedule analyzer — pure functions for detecting schedule issues.
 * No DB or LLM dependencies.
 */

export type CalendarEvent = {
  id: string
  title: string
  start_time: string // ISO
  end_time: string   // ISO
  location?: string | null
}

export type ScheduleIssue = {
  type: 'back_to_back' | 'blocked_hours_violation' | 'fragmented_time' | 'conflict' | 'overbooked_day' | 'reschedule_opportunity'
  severity: 'info' | 'warning' | 'critical'
  title: string
  description: string
  affectedEventIds: string[]
  suggestedAction?: {
    action: string
    params: Record<string, unknown>
  }
}

export type AnalyzerSettings = {
  bufferMinutes?: number       // min gap between meetings (default 15)
  minFreeBlockMinutes?: number // min useful free block (default 30)
  maxMeetingHours?: number     // overbooked threshold (default 6)
  workingHoursStart?: number   // hour of day, default 9
  workingHoursEnd?: number     // hour of day, default 17
}

const DEFAULTS: Required<AnalyzerSettings> = {
  bufferMinutes: 15,
  minFreeBlockMinutes: 30,
  maxMeetingHours: 6,
  workingHoursStart: 9,
  workingHoursEnd: 17,
}

function mergeSettings(s?: AnalyzerSettings): Required<AnalyzerSettings> {
  return { ...DEFAULTS, ...s }
}

function sortByStart(events: CalendarEvent[]): CalendarEvent[] {
  return [...events].sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())
}

function durationMinutes(start: string, end: string): number {
  return (new Date(end).getTime() - new Date(start).getTime()) / 60000
}

function gapMinutes(endA: string, startB: string): number {
  return (new Date(startB).getTime() - new Date(endA).getTime()) / 60000
}

/**
 * Detect back-to-back meetings with insufficient buffer.
 */
export function detectBackToBack(events: CalendarEvent[], bufferMinutes = 15): ScheduleIssue[] {
  const sorted = sortByStart(events)
  const issues: ScheduleIssue[] = []

  for (let i = 0; i < sorted.length - 1; i++) {
    const gap = gapMinutes(sorted[i].end_time, sorted[i + 1].start_time)
    if (gap >= 0 && gap < bufferMinutes) {
      issues.push({
        type: 'back_to_back',
        severity: gap === 0 ? 'warning' : 'info',
        title: 'Back-to-back meetings',
        description: `"${sorted[i].title}" ends ${gap === 0 ? 'exactly when' : `${gap}min before`} "${sorted[i + 1].title}" starts. Consider adding a ${bufferMinutes}min buffer.`,
        affectedEventIds: [sorted[i].id, sorted[i + 1].id],
        suggestedAction: {
          action: 'add_buffer',
          params: { eventId: sorted[i + 1].id, bufferMinutes },
        },
      })
    }
  }

  return issues
}

/**
 * Detect time conflicts (overlapping events).
 */
export function detectConflicts(events: CalendarEvent[]): ScheduleIssue[] {
  const sorted = sortByStart(events)
  const issues: ScheduleIssue[] = []

  for (let i = 0; i < sorted.length - 1; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const startB = new Date(sorted[j].start_time).getTime()
      const endA = new Date(sorted[i].end_time).getTime()
      if (startB >= endA) break // no more overlaps with event i

      issues.push({
        type: 'conflict',
        severity: 'critical',
        title: 'Schedule conflict',
        description: `"${sorted[i].title}" overlaps with "${sorted[j].title}".`,
        affectedEventIds: [sorted[i].id, sorted[j].id],
      })
    }
  }

  return issues
}

/**
 * Detect fragmented free time — gaps that are too short to be useful.
 */
export function detectFragmentedTime(events: CalendarEvent[], minBlockMinutes = 30): ScheduleIssue[] {
  const sorted = sortByStart(events)
  const issues: ScheduleIssue[] = []

  for (let i = 0; i < sorted.length - 1; i++) {
    const gap = gapMinutes(sorted[i].end_time, sorted[i + 1].start_time)
    if (gap > 0 && gap < minBlockMinutes) {
      issues.push({
        type: 'fragmented_time',
        severity: 'info',
        title: 'Fragmented free time',
        description: `Only ${Math.round(gap)}min gap between "${sorted[i].title}" and "${sorted[i + 1].title}". Consider consolidating meetings.`,
        affectedEventIds: [sorted[i].id, sorted[i + 1].id],
      })
    }
  }

  return issues
}

/**
 * Detect overbooked days (too many meeting hours).
 */
export function detectOverbooked(events: CalendarEvent[], maxHours = 6): ScheduleIssue[] {
  const totalMinutes = events.reduce((sum, e) => sum + durationMinutes(e.start_time, e.end_time), 0)
  const totalHours = totalMinutes / 60

  if (totalHours > maxHours) {
    return [{
      type: 'overbooked_day',
      severity: totalHours > maxHours * 1.5 ? 'critical' : 'warning',
      title: 'Overbooked day',
      description: `${totalHours.toFixed(1)} hours of meetings scheduled (limit: ${maxHours}h). Consider declining or rescheduling some.`,
      affectedEventIds: events.map(e => e.id),
      suggestedAction: {
        action: 'review_meetings',
        params: { totalHours, maxHours },
      },
    }]
  }

  return []
}

/**
 * Analyze a single day's events for all issue types.
 */
export function analyzeDay(events: CalendarEvent[], settings?: AnalyzerSettings): ScheduleIssue[] {
  const s = mergeSettings(settings)
  if (events.length === 0) return []

  return [
    ...detectConflicts(events),
    ...detectBackToBack(events, s.bufferMinutes),
    ...detectFragmentedTime(events, s.minFreeBlockMinutes),
    ...detectOverbooked(events, s.maxMeetingHours),
  ]
}

/**
 * Analyze a week of events grouped by day.
 */
export function analyzeWeek(
  eventsByDay: Record<string, CalendarEvent[]>,
  settings?: AnalyzerSettings
): Record<string, ScheduleIssue[]> {
  const result: Record<string, ScheduleIssue[]> = {}
  for (const [day, events] of Object.entries(eventsByDay)) {
    const issues = analyzeDay(events, settings)
    if (issues.length > 0) {
      result[day] = issues
    }
  }
  return result
}

/**
 * Compute free blocks in a day (for briefing and alternative time finder).
 */
export function computeFreeBlocks(
  events: CalendarEvent[],
  dayStart: Date,
  dayEnd: Date
): { start: Date; end: Date; durationMinutes: number }[] {
  const sorted = sortByStart(events)
  const blocks: { start: Date; end: Date; durationMinutes: number }[] = []
  let cursor = dayStart.getTime()

  for (const event of sorted) {
    const eventStart = new Date(event.start_time).getTime()
    const eventEnd = new Date(event.end_time).getTime()

    if (eventStart > cursor) {
      const dur = (eventStart - cursor) / 60000
      if (dur >= 1) {
        blocks.push({
          start: new Date(cursor),
          end: new Date(eventStart),
          durationMinutes: dur,
        })
      }
    }

    cursor = Math.max(cursor, eventEnd)
  }

  if (cursor < dayEnd.getTime()) {
    const dur = (dayEnd.getTime() - cursor) / 60000
    if (dur >= 1) {
      blocks.push({
        start: new Date(cursor),
        end: dayEnd,
        durationMinutes: dur,
      })
    }
  }

  return blocks
}
