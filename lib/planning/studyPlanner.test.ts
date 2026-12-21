import { describe, expect, it } from 'vitest'
import { generateStudyBlocks, planBlockSizes } from './studyPlanner'

const BASE_PREFS = {
  quietHoursStart: 22,
  quietHoursEnd: 8,
  maxDailyStudyHours: 3,
  preferredBlockMinutes: 90,
}

const NOW = new Date('2026-03-01T10:00:00Z')
const FRIDAY = new Date('2026-03-06T23:59:00Z')

function minutesBetween(startIso: string, endIso: string): number {
  return (new Date(endIso).getTime() - new Date(startIso).getTime()) / (60 * 1000)
}

describe('studyPlanner.ts', () => {
  it('TC-SP-01: Basic generation', () => {
    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 3,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    expect(blocks).toHaveLength(2)
    for (const block of blocks) {
      expect(new Date(block.start_time_iso).getTime()).toBeGreaterThanOrEqual(NOW.getTime())
    }

    const deadline = new Date(FRIDAY.getTime() - 2 * 60 * 60 * 1000)
    for (const block of blocks) {
      expect(new Date(block.end_time_iso).getTime()).toBeLessThanOrEqual(deadline.getTime())
    }
  })

  it('TC-SP-02: Quiet hours respected', () => {
    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 3,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    for (const block of blocks) {
      const hour = new Date(block.start_time_iso).getUTCHours()
      const inQuiet = hour >= 22 || hour < 8
      expect(inQuiet).toBe(false)
    }
  })

  it('TC-SP-03: Existing event overlap avoided', () => {
    const existingEvents = [
      {
        start_time: '2026-03-02T10:00:00Z',
        end_time: '2026-03-02T13:00:00Z',
      },
    ]

    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 3,
      existingEvents,
      preferences: BASE_PREFS,
      now: NOW,
    })

    for (const block of blocks) {
      const blockStart = new Date(block.start_time_iso)
      const blockEnd = new Date(block.end_time_iso)
      const evStart = new Date(existingEvents[0].start_time)
      const evEnd = new Date(existingEvents[0].end_time)
      const overlaps = blockStart < evEnd && blockEnd > evStart
      expect(overlaps).toBe(false)
    }
  })

  it('TC-SP-04: Daily cap enforced', () => {
    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 6,
      existingEvents: [],
      preferences: { ...BASE_PREFS, maxDailyStudyHours: 1.5 },
      now: NOW,
    })

    const byDay: Record<string, number> = {}
    for (const block of blocks) {
      const dayKey = block.start_time_iso.slice(0, 10)
      byDay[dayKey] = (byDay[dayKey] ?? 0) + minutesBetween(block.start_time_iso, block.end_time_iso)
    }

    for (const minutes of Object.values(byDay)) {
      expect(minutes).toBeLessThanOrEqual(90)
    }
  })

  it('TC-SP-05: Remainder block appended', () => {
    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 2,
      existingEvents: [],
      preferences: { ...BASE_PREFS, preferredBlockMinutes: 80 },
      now: NOW,
    })

    const totalMinutes = blocks.reduce(
      (sum, block) => sum + minutesBetween(block.start_time_iso, block.end_time_iso),
      0
    )

    const last = blocks[blocks.length - 1]
    expect(minutesBetween(last.start_time_iso, last.end_time_iso)).toBeLessThan(80)
    expect(totalMinutes).toBe(120)
  })

  it('TC-SP-06: Empty array when nothing fits', () => {
    const blocks = generateStudyBlocks({
      dueDate: new Date(NOW.getTime() + 1 * 60 * 60 * 1000),
      estimatedHours: 2,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    expect(blocks).toEqual([])
  })

  it('TC-SP-07: Block titles follow "Study block N of T" pattern', () => {
    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 3,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    expect(blocks[0]?.title).toBe(`Study block 1 of ${blocks.length}`)
    expect(blocks[blocks.length - 1]?.title).toBe(`Study block ${blocks.length} of ${blocks.length}`)
  })

  it('TC-SP-08: Determinism', () => {
    const params = {
      dueDate: FRIDAY,
      estimatedHours: 3,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    }

    const result1 = generateStudyBlocks(params)
    const result2 = generateStudyBlocks(params)
    expect(JSON.stringify(result1)).toBe(JSON.stringify(result2))
  })

  it('TC-SP-09: 2-hour buffer before deadline', () => {
    const dueDate = new Date(NOW.getTime() + 5 * 60 * 60 * 1000)
    const blocks = generateStudyBlocks({
      dueDate,
      estimatedHours: 1,
      existingEvents: [],
      preferences: BASE_PREFS,
      now: NOW,
    })

    const deadline = dueDate.getTime() - 2 * 60 * 60 * 1000
    for (const block of blocks) {
      expect(new Date(block.end_time_iso).getTime()).toBeLessThanOrEqual(deadline)
    }
  })
})

describe('generateStudyBlocks buffering', () => {
  // "an event from 9-10 and 10-11 doesn't give me any time" — the walk used to
  // advance cursor = slotEnd, so a multi-block plan came out as one unbroken
  // wall of study with no gap to stand up between blocks.
  it('leaves a gap between consecutive generated blocks', () => {
    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 3,
      existingEvents: [],
      preferences: { ...BASE_PREFS, bufferMinutes: 15 },
      now: NOW,
    })
    expect(blocks.length).toBeGreaterThan(1)
    for (let i = 1; i < blocks.length; i++) {
      const prevEnd = new Date(blocks[i - 1].end_time_iso).getTime()
      const thisStart = new Date(blocks[i].start_time_iso).getTime()
      if (thisStart - prevEnd < 12 * 60 * 60 * 1000) {
        // Same-day neighbours must be separated by at least the buffer.
        expect(thisStart - prevEnd).toBeGreaterThanOrEqual(15 * 60 * 1000)
      }
    }
  })

  it('keeps a block from abutting an existing calendar event', () => {
    const meeting = { start_time: '2026-03-02T15:00:00Z', end_time: '2026-03-02T16:00:00Z' }
    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 1.5,
      existingEvents: [meeting],
      preferences: { ...BASE_PREFS, bufferMinutes: 15 },
      now: NOW,
    })
    const mStart = new Date(meeting.start_time).getTime()
    const mEnd = new Date(meeting.end_time).getTime()
    for (const b of blocks) {
      const s = new Date(b.start_time_iso).getTime()
      const e = new Date(b.end_time_iso).getTime()
      // No block may come within the buffer of the meeting on either side.
      expect(s < mEnd + 15 * 60 * 1000 && e > mStart - 15 * 60 * 1000).toBe(false)
    }
  })

  it('packs back-to-back when the buffer is explicitly zero', () => {
    const blocks = generateStudyBlocks({
      dueDate: FRIDAY,
      estimatedHours: 3,
      existingEvents: [],
      preferences: { ...BASE_PREFS, bufferMinutes: 0 },
      now: NOW,
    })
    const sameDayAdjacent = blocks.some((b, i) =>
      i > 0 && new Date(b.start_time_iso).getTime() === new Date(blocks[i - 1].end_time_iso).getTime())
    expect(sameDayAdjacent).toBe(true)
  })
})

describe('generateStudyBlocks placement quality', () => {
  // Observed on a real "6-7 hours of CEN homework by Sunday" run:
  //   Fri 7:59 PM 90m | Sat 8:14 AM 90m | Sat 9:59 AM 90m | Sat 8:14 PM 90m | Sun 8:14 AM 30m
  // Three problems: ragged clock times, a 30-minute runt, and 4.5 hours on a
  // Saturday under a 3-hour cap.
  const EDT = 240
  const FRI_EVENING = new Date('2026-07-31T22:59:00Z') // 6:59 PM EDT
  const SUNDAY = new Date('2026-08-02T23:59:00Z')
  const PREFS = { ...BASE_PREFS, bufferMinutes: 15 }

  const plan = (hours: number) => generateStudyBlocks({
    dueDate: SUNDAY,
    estimatedHours: hours,
    existingEvents: [],
    preferences: PREFS,
    now: FRI_EVENING,
    timezoneOffsetMinutes: EDT,
  })

  it('starts every block on a quarter-hour in local time', () => {
    for (const block of plan(6.5)) {
      const localMinutes = new Date(new Date(block.start_time_iso).getTime() - EDT * 60_000).getUTCMinutes()
      expect(localMinutes % 15).toBe(0)
    }
  })

  it('never leaves a sub-hour runt at the end of a multi-block plan', () => {
    const blocks = plan(6.5)
    expect(blocks.length).toBeGreaterThan(1)
    const durations = blocks.map((b) =>
      (new Date(b.end_time_iso).getTime() - new Date(b.start_time_iso).getTime()) / 60_000)
    expect(Math.min(...durations)).toBeGreaterThanOrEqual(45)
  })

  it('splits two hours evenly instead of 90 plus 30', () => {
    const durations = plan(2).map((b) =>
      (new Date(b.end_time_iso).getTime() - new Date(b.start_time_iso).getTime()) / 60_000)
    expect(durations).toEqual([60, 60])
  })

  it('caps load by the user\'s local day, not the UTC day', () => {
    // An 8 PM EDT block is already tomorrow in UTC. Keying the cap on the UTC
    // date let a "3 hours a day" limit put 4.5 hours on one Saturday.
    const byLocalDay: Record<string, number> = {}
    for (const block of plan(6.5)) {
      const start = new Date(block.start_time_iso)
      const key = new Date(start.getTime() - EDT * 60_000).toISOString().slice(0, 10)
      const minutes = (new Date(block.end_time_iso).getTime() - start.getTime()) / 60_000
      byLocalDay[key] = (byLocalDay[key] ?? 0) + minutes
    }
    for (const [day, minutes] of Object.entries(byLocalDay)) {
      expect(minutes, `${day} exceeds the daily cap`).toBeLessThanOrEqual(BASE_PREFS.maxDailyStudyHours * 60)
    }
  })

  it('still schedules the full requested time', () => {
    const total = plan(6.5).reduce((sum, b) =>
      sum + (new Date(b.end_time_iso).getTime() - new Date(b.start_time_iso).getTime()) / 60_000, 0)
    expect(total).toBe(390)
  })
})

describe('planBlockSizes', () => {
  it('sums exactly to the requested minutes', () => {
    for (const total of [60, 120, 150, 390, 480]) {
      expect(planBlockSizes(total, 90).reduce((a, b) => a + b, 0)).toBe(total)
    }
  })

  it('keeps every block on the 15-minute grain', () => {
    for (const size of planBlockSizes(390, 90)) expect(size % 15).toBe(0)
  })

  it('returns nothing for a sliver', () => {
    expect(planBlockSizes(10, 90)).toEqual([])
  })
})
