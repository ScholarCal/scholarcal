/**
 * Study Suggestion Engine — identifies under-studied courses and proposes
 * study blocks in available free time slots.
 */

import type { Course, Session } from './tracker'
import { computeWeightedReport } from './tracker'

// ---------- Types ----------

export type ProposedStudyBlock = {
  course_id: string
  course_name: string
  start_time: string // ISO datetime
  end_time: string   // ISO datetime
  reason: string
}

export type CalendarEvent = {
  start_time: string // ISO datetime
  end_time: string   // ISO datetime
}

export type SuggestionSettings = {
  /** Preferred study start hour (0-23, default 9) */
  preferredStartHour?: number
  /** Preferred study end hour (0-23, default 21) */
  preferredEndHour?: number
  /** Target engagement score (default 70) */
  targetScore?: number
  /** Study block duration in minutes (default 60) */
  blockDurationMinutes?: number
  /** Max blocks to suggest (default 5) */
  maxBlocks?: number
  /** Days ahead to look for free slots (default 7) */
  daysAhead?: number
  /** User timezone (default 'America/New_York') */
  timezone?: string
}

const DEFAULTS: Required<SuggestionSettings> = {
  preferredStartHour: 9,
  preferredEndHour: 21,
  targetScore: 70,
  blockDurationMinutes: 60,
  maxBlocks: 5,
  daysAhead: 7,
  timezone: 'America/New_York',
}

// ---------- Core ----------

/** Generate study block suggestions based on engagement gaps and free time. */
export function generateStudySuggestions(
  courses: Course[],
  sessions: Session[],
  events: CalendarEvent[],
  settings: SuggestionSettings = {},
): ProposedStudyBlock[] {
  const cfg = { ...DEFAULTS, ...settings }

  if (courses.length === 0) return []

  const report = computeWeightedReport(courses, sessions)

  // Sort courses by weighted contribution (ascending = most underserved first)
  const rankedCourses = [...report.courseStats]
    .sort((a, b) => a.weightedContribution - b.weightedContribution)

  // Find free slots in next N days
  const freeSlots = findFreeSlots(events, cfg)

  const blocks: ProposedStudyBlock[] = []
  let slotIdx = 0

  for (const cs of rankedCourses) {
    if (blocks.length >= cfg.maxBlocks) break
    if (slotIdx >= freeSlots.length) break

    // Build reason
    const reason = cs.sessionCount === 0
      ? `No study sessions logged for ${cs.courseName} yet`
      : cs.weightedContribution < cfg.targetScore * cs.weight
        ? `${cs.courseName} engagement is below target (${cs.weightedContribution.toFixed(1)} weighted score)`
        : `Maintain ${cs.courseName} engagement`

    // Skip if already at target
    if (cs.weightedContribution >= cfg.targetScore * cs.weight && cs.sessionCount > 0) continue

    const slot = freeSlots[slotIdx]
    slotIdx++

    blocks.push({
      course_id: cs.courseId,
      course_name: cs.courseName,
      start_time: slot.start,
      end_time: slot.end,
      reason,
    })
  }

  return blocks
}

// ---------- Free Slot Finder ----------

type TimeSlot = { start: string; end: string }

function findFreeSlots(
  events: CalendarEvent[],
  cfg: Required<SuggestionSettings>,
): TimeSlot[] {
  const slots: TimeSlot[] = []
  const now = new Date()

  for (let d = 0; d < cfg.daysAhead; d++) {
    const dayStart = new Date(now)
    dayStart.setDate(now.getDate() + d)
    dayStart.setHours(cfg.preferredStartHour, 0, 0, 0)

    const dayEnd = new Date(dayStart)
    dayEnd.setHours(cfg.preferredEndHour, 0, 0, 0)

    // Skip if day start is in the past
    if (dayEnd <= now) continue

    // Adjust start if today and we're past preferred start
    const effectiveStart = d === 0 && now > dayStart ? roundUpToHour(now) : dayStart

    if (effectiveStart >= dayEnd) continue

    // Get events for this day
    const dayEvents = events
      .filter((e) => {
        const eStart = new Date(e.start_time)
        const eEnd = new Date(e.end_time)
        return eStart < dayEnd && eEnd > effectiveStart
      })
      .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())

    // Find gaps
    let cursor = effectiveStart.getTime()
    for (const ev of dayEvents) {
      const evStart = new Date(ev.start_time).getTime()
      const evEnd = new Date(ev.end_time).getTime()

      if (evStart > cursor) {
        const gapMinutes = (evStart - cursor) / 60000
        if (gapMinutes >= cfg.blockDurationMinutes) {
          const blockEnd = new Date(cursor + cfg.blockDurationMinutes * 60000)
          slots.push({
            start: new Date(cursor).toISOString(),
            end: blockEnd.toISOString(),
          })
        }
      }
      cursor = Math.max(cursor, evEnd)
    }

    // Gap after last event
    if (cursor < dayEnd.getTime()) {
      const gapMinutes = (dayEnd.getTime() - cursor) / 60000
      if (gapMinutes >= cfg.blockDurationMinutes) {
        const blockEnd = new Date(cursor + cfg.blockDurationMinutes * 60000)
        slots.push({
          start: new Date(cursor).toISOString(),
          end: blockEnd.toISOString(),
        })
      }
    }
  }

  return slots
}

function roundUpToHour(d: Date): Date {
  const result = new Date(d)
  if (result.getMinutes() > 0 || result.getSeconds() > 0) {
    result.setHours(result.getHours() + 1, 0, 0, 0)
  }
  return result
}
