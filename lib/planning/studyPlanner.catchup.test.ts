import { describe, expect, it } from 'vitest'
import { generateStudyBlocks, CATCH_UP_WINDOW_DAYS } from './studyPlanner'

const BASE_PREFS = {
  quietHoursStart: 22,
  quietHoursEnd: 8,
  maxDailyStudyHours: 3,
  preferredBlockMinutes: 90,
}

const NOW = new Date('2026-03-01T10:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000

describe('studyPlanner catch-up mode (overdue assignments)', () => {
  it('TC-CU-01: due 1 hour ago still generates blocks, starting from now', () => {
    const dueDate = new Date(NOW.getTime() - 60 * 60 * 1000)
    const blocks = generateStudyBlocks({
      dueDate,
      estimatedHours: 3,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    expect(blocks.length).toBeGreaterThan(0)
    for (const block of blocks) {
      // catch-up starts promptly (15 min lead), not the usual 1 h lead
      expect(new Date(block.start_time_iso).getTime()).toBeGreaterThanOrEqual(
        NOW.getTime() + 15 * 60 * 1000,
      )
    }
  })

  it('TC-CU-02: due 3 days ago still generates blocks', () => {
    const dueDate = new Date(NOW.getTime() - 3 * DAY_MS)
    const blocks = generateStudyBlocks({
      dueDate,
      estimatedHours: 2,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    expect(blocks.length).toBeGreaterThan(0)
  })

  it('TC-CU-03: catch-up blocks all end within the catch-up window', () => {
    const dueDate = new Date(NOW.getTime() - 60 * 60 * 1000)
    const blocks = generateStudyBlocks({
      dueDate,
      estimatedHours: 3,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    const windowEnd = NOW.getTime() + CATCH_UP_WINDOW_DAYS * DAY_MS
    for (const block of blocks) {
      expect(new Date(block.end_time_iso).getTime()).toBeLessThanOrEqual(windowEnd)
    }
  })

  it('TC-CU-04: quiet hours are still respected in catch-up mode', () => {
    const dueDate = new Date(NOW.getTime() - 60 * 60 * 1000)
    const blocks = generateStudyBlocks({
      dueDate,
      estimatedHours: 3,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    for (const block of blocks) {
      for (const iso of [block.start_time_iso, block.end_time_iso]) {
        const hour = new Date(iso).getUTCHours()
        const inQuiet = hour >= 22 || hour < 8
        expect(inQuiet).toBe(false)
      }
    }
  })

  it('TC-CU-05: existing events are avoided in catch-up mode', () => {
    const dueDate = new Date(NOW.getTime() - 60 * 60 * 1000)
    const existingEvents = [
      { start_time: '2026-03-01T10:00:00Z', end_time: '2026-03-01T15:00:00Z' },
    ]
    const blocks = generateStudyBlocks({
      dueDate,
      estimatedHours: 2,
      existingEvents,
      preferences: BASE_PREFS,
      now: NOW,
    })

    expect(blocks.length).toBeGreaterThan(0)
    for (const block of blocks) {
      const blockStart = new Date(block.start_time_iso)
      const blockEnd = new Date(block.end_time_iso)
      const overlaps =
        blockStart < new Date(existingEvents[0].end_time) &&
        blockEnd > new Date(existingEvents[0].start_time)
      expect(overlaps).toBe(false)
    }
  })

  it('TC-CU-06: daily study cap is still respected in catch-up mode', () => {
    const dueDate = new Date(NOW.getTime() - 60 * 60 * 1000)
    const blocks = generateStudyBlocks({
      dueDate,
      estimatedHours: 8,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    const perDay: Record<string, number> = {}
    for (const block of blocks) {
      const day = block.start_time_iso.slice(0, 10)
      const minutes =
        (new Date(block.end_time_iso).getTime() - new Date(block.start_time_iso).getTime()) /
        (60 * 1000)
      perDay[day] = (perDay[day] ?? 0) + minutes
    }
    for (const minutes of Object.values(perDay)) {
      expect(minutes).toBeLessThanOrEqual(BASE_PREFS.maxDailyStudyHours * 60)
    }
  })

  it('TC-CU-07: catch-up blocks are labeled as catch-up', () => {
    const dueDate = new Date(NOW.getTime() - 60 * 60 * 1000)
    const blocks = generateStudyBlocks({
      dueDate,
      estimatedHours: 2,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    expect(blocks.length).toBeGreaterThan(0)
    for (const block of blocks) {
      expect(block.description.toLowerCase()).toContain('catch-up')
    }
  })

  it('TC-CU-08: future due dates behave exactly as before (regression)', () => {
    const futureDue = new Date('2026-03-06T23:59:00Z')
    const blocks = generateStudyBlocks({
      dueDate: futureDue,
      estimatedHours: 3,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    // Mirrors TC-SP-01 in studyPlanner.test.ts
    expect(blocks).toHaveLength(2)
    const deadline = new Date(futureDue.getTime() - 2 * 60 * 60 * 1000)
    for (const block of blocks) {
      expect(new Date(block.end_time_iso).getTime()).toBeLessThanOrEqual(deadline.getTime())
      expect(block.description.toLowerCase()).not.toContain('catch-up')
    }
  })
})
