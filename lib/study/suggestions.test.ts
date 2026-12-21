import { describe, expect, it } from 'vitest'
import { generateStudySuggestions } from './suggestions'
import type { CalendarEvent, SuggestionSettings } from './suggestions'
import type { Course, Session } from './tracker'

// ---------- Fixtures ----------

const COURSES: Course[] = [
  { id: 'c1', name: 'Math', weight: 0.3, color: '#f00', archived: false },
  { id: 'c2', name: 'CS', weight: 0.4, color: '#0f0', archived: false },
  { id: 'c3', name: 'English', weight: 0.3, color: '#00f', archived: false },
]

function makeSession(courseId: string, minutes: number, daysAgo: number): Session {
  const d = new Date()
  d.setDate(d.getDate() - daysAgo)
  return {
    id: `s-${Math.random().toString(36).slice(2, 8)}`,
    course_id: courseId,
    duration_minutes: minutes,
    notes: null,
    logged_at: d.toISOString(),
    source: 'manual',
  }
}

// ---------- Tests ----------

describe('suggestions', () => {
  it('TC-SUG-01: returns empty for no courses', () => {
    expect(generateStudySuggestions([], [], [])).toEqual([])
  })

  it('TC-SUG-02: suggests blocks for under-studied courses', () => {
    // Only CS has sessions, Math and English have none
    const sessions = [makeSession('c2', 120, 1)]
    const events: CalendarEvent[] = []
    const settings: SuggestionSettings = {
      maxBlocks: 3,
      daysAhead: 3,
      blockDurationMinutes: 30,
    }

    const blocks = generateStudySuggestions(COURSES, sessions, events, settings)
    expect(blocks.length).toBeGreaterThan(0)
    // Math or English should be suggested first (0 sessions)
    const courseNames = blocks.map((b) => b.course_name)
    expect(courseNames.some((n) => n === 'Math' || n === 'English')).toBe(true)
  })

  it('TC-SUG-03: respects maxBlocks limit', () => {
    const sessions: Session[] = []
    const blocks = generateStudySuggestions(COURSES, sessions, [], {
      maxBlocks: 2,
      daysAhead: 7,
    })
    expect(blocks.length).toBeLessThanOrEqual(2)
  })

  it('TC-SUG-04: avoids time slots with existing events', () => {
    const sessions: Session[] = []
    // Block the entire preferred study window for the next 7 days
    const events: CalendarEvent[] = []
    for (let d = 0; d < 7; d++) {
      const start = new Date()
      start.setDate(start.getDate() + d)
      start.setHours(0, 0, 0, 0)
      const end = new Date(start)
      end.setHours(23, 59, 59, 0)
      events.push({
        start_time: start.toISOString(),
        end_time: end.toISOString(),
      })
    }

    const blocks = generateStudySuggestions(COURSES, sessions, events, { daysAhead: 7 })
    expect(blocks).toHaveLength(0)
  })

  it('TC-SUG-05: each block has required fields', () => {
    const sessions: Session[] = []
    const blocks = generateStudySuggestions(COURSES, sessions, [], {
      maxBlocks: 1,
      daysAhead: 3,
    })

    if (blocks.length > 0) {
      const b = blocks[0]
      expect(b.course_id).toBeTruthy()
      expect(b.course_name).toBeTruthy()
      expect(b.start_time).toBeTruthy()
      expect(b.end_time).toBeTruthy()
      expect(b.reason).toBeTruthy()
      // end > start
      expect(new Date(b.end_time).getTime()).toBeGreaterThan(new Date(b.start_time).getTime())
    }
  })
})
