import { describe, expect, it } from 'vitest'
import {
  detectBackToBack,
  detectConflicts,
  detectFragmentedTime,
  detectOverbooked,
  analyzeDay,
  computeFreeBlocks,
  type CalendarEvent,
} from './scheduleAnalyzer'

// ── Helpers ──────────────────────────────────────────────────────────

function makeEvent(id: string, title: string, start: string, end: string): CalendarEvent {
  return { id, title, start_time: start, end_time: end }
}

// Fixed date: 2026-03-10 (Tuesday)
const D = '2026-03-10'

describe('detectBackToBack', () => {
  it('TC-BB-01: zero-gap triggers warning severity', () => {
    const events = [
      makeEvent('a', 'Meeting A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'Meeting B', `${D}T10:00:00`, `${D}T11:00:00`),
    ]
    const issues = detectBackToBack(events)
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('warning')
    expect(issues[0].type).toBe('back_to_back')
    expect(issues[0].affectedEventIds).toEqual(['a', 'b'])
  })

  it('TC-BB-02: small gap (5min) triggers info severity', () => {
    const events = [
      makeEvent('a', 'Meeting A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'Meeting B', `${D}T10:05:00`, `${D}T11:00:00`),
    ]
    const issues = detectBackToBack(events)
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('info')
    expect(issues[0].description).toContain('5min before')
  })

  it('TC-BB-03: sufficient gap (15min) triggers no issue', () => {
    const events = [
      makeEvent('a', 'Meeting A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'Meeting B', `${D}T10:15:00`, `${D}T11:00:00`),
    ]
    expect(detectBackToBack(events)).toHaveLength(0)
  })

  it('TC-BB-04: large gap (30min) triggers no issue', () => {
    const events = [
      makeEvent('a', 'Meeting A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'Meeting B', `${D}T10:30:00`, `${D}T11:00:00`),
    ]
    expect(detectBackToBack(events)).toHaveLength(0)
  })

  it('TC-BB-05: no events returns empty array', () => {
    expect(detectBackToBack([])).toEqual([])
  })

  it('TC-BB-06: single event returns empty array', () => {
    const events = [makeEvent('a', 'Solo', `${D}T09:00:00`, `${D}T10:00:00`)]
    expect(detectBackToBack(events)).toEqual([])
  })

  it('TC-BB-07: custom buffer (30min) catches 20min gap', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'B', `${D}T10:20:00`, `${D}T11:00:00`),
    ]
    const issues = detectBackToBack(events, 30)
    expect(issues).toHaveLength(1)
    expect(issues[0].suggestedAction?.params.bufferMinutes).toBe(30)
  })

  it('TC-BB-08: overlapping events (negative gap) are not flagged', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:30:00`),
      makeEvent('b', 'B', `${D}T10:00:00`, `${D}T11:00:00`),
    ]
    // gap is -30, not >= 0, so no back-to-back
    expect(detectBackToBack(events)).toHaveLength(0)
  })
})

describe('detectConflicts', () => {
  it('TC-CF-01: overlapping events detected as critical', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:30:00`),
      makeEvent('b', 'B', `${D}T10:00:00`, `${D}T11:00:00`),
    ]
    const issues = detectConflicts(events)
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('critical')
    expect(issues[0].type).toBe('conflict')
    expect(issues[0].affectedEventIds).toEqual(['a', 'b'])
  })

  it('TC-CF-02: non-overlapping events produce no conflicts', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'B', `${D}T10:00:00`, `${D}T11:00:00`),
    ]
    expect(detectConflicts(events)).toHaveLength(0)
  })

  it('TC-CF-03: contained event (B inside A) detected', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T12:00:00`),
      makeEvent('b', 'B', `${D}T10:00:00`, `${D}T11:00:00`),
    ]
    const issues = detectConflicts(events)
    expect(issues).toHaveLength(1)
    expect(issues[0].description).toContain('overlaps')
  })

  it('TC-CF-04: three-way overlap produces multiple issues', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T11:00:00`),
      makeEvent('b', 'B', `${D}T10:00:00`, `${D}T12:00:00`),
      makeEvent('c', 'C', `${D}T10:30:00`, `${D}T11:30:00`),
    ]
    const issues = detectConflicts(events)
    // A overlaps B, A overlaps C, B overlaps C
    expect(issues).toHaveLength(3)
  })

  it('TC-CF-05: empty events returns empty array', () => {
    expect(detectConflicts([])).toEqual([])
  })
})

describe('detectFragmentedTime', () => {
  it('TC-FT-01: short gap (20min) flagged as fragmented', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'B', `${D}T10:20:00`, `${D}T11:00:00`),
    ]
    const issues = detectFragmentedTime(events)
    expect(issues).toHaveLength(1)
    expect(issues[0].type).toBe('fragmented_time')
    expect(issues[0].description).toContain('20min gap')
  })

  it('TC-FT-02: long gap (60min) not flagged', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'B', `${D}T11:00:00`, `${D}T12:00:00`),
    ]
    expect(detectFragmentedTime(events)).toHaveLength(0)
  })

  it('TC-FT-03: exactly 30min gap not flagged (default minBlock)', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'B', `${D}T10:30:00`, `${D}T11:00:00`),
    ]
    expect(detectFragmentedTime(events)).toHaveLength(0)
  })

  it('TC-FT-04: zero gap not flagged (gap must be > 0)', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'B', `${D}T10:00:00`, `${D}T11:00:00`),
    ]
    expect(detectFragmentedTime(events)).toHaveLength(0)
  })

  it('TC-FT-05: no events returns empty', () => {
    expect(detectFragmentedTime([])).toEqual([])
  })
})

describe('detectOverbooked', () => {
  it('TC-OB-01: under limit returns no issues', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'B', `${D}T11:00:00`, `${D}T12:00:00`),
    ]
    expect(detectOverbooked(events)).toHaveLength(0)
  })

  it('TC-OB-02: at limit (exactly 6h) returns no issues', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T12:00:00`),
      makeEvent('b', 'B', `${D}T13:00:00`, `${D}T16:00:00`),
    ]
    expect(detectOverbooked(events, 6)).toHaveLength(0)
  })

  it('TC-OB-03: over limit (7h) returns warning severity', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T12:30:00`),
      makeEvent('b', 'B', `${D}T13:00:00`, `${D}T16:30:00`),
    ]
    const issues = detectOverbooked(events, 6)
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('warning')
    expect(issues[0].type).toBe('overbooked_day')
  })

  it('TC-OB-04: way over limit (>1.5x) returns critical severity', () => {
    // 10h total, maxHours=6, 10 > 6*1.5=9
    const events = [
      makeEvent('a', 'A', `${D}T07:00:00`, `${D}T12:00:00`),
      makeEvent('b', 'B', `${D}T12:00:00`, `${D}T17:00:00`),
    ]
    const issues = detectOverbooked(events, 6)
    expect(issues).toHaveLength(1)
    expect(issues[0].severity).toBe('critical')
  })

  it('TC-OB-05: empty events returns no issues', () => {
    expect(detectOverbooked([])).toHaveLength(0)
  })
})

describe('analyzeDay', () => {
  it('TC-AD-01: empty day returns no issues', () => {
    expect(analyzeDay([])).toEqual([])
  })

  it('TC-AD-02: combined analysis detects multiple issue types', () => {
    // Overlapping: A and B overlap
    // Back-to-back: B and C are back-to-back (0 gap)
    // Overbooked: 8h total with default 6h limit
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T11:30:00`),
      makeEvent('b', 'B', `${D}T11:00:00`, `${D}T14:00:00`),
      makeEvent('c', 'C', `${D}T14:00:00`, `${D}T17:00:00`),
    ]
    const issues = analyzeDay(events)
    const types = issues.map(i => i.type)
    expect(types).toContain('conflict')
    expect(types).toContain('back_to_back')
    expect(types).toContain('overbooked_day')
  })

  it('TC-AD-03: respects custom settings', () => {
    // 2 events with 10min gap, 3h total
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:30:00`),
      makeEvent('b', 'B', `${D}T10:40:00`, `${D}T12:10:00`),
    ]
    // bufferMinutes=5 -> 10min gap is fine; maxMeetingHours=2 -> 3h overbooked
    const issues = analyzeDay(events, { bufferMinutes: 5, maxMeetingHours: 2 })
    const types = issues.map(i => i.type)
    expect(types).not.toContain('back_to_back')
    expect(types).toContain('overbooked_day')
  })
})

describe('computeFreeBlocks', () => {
  const dayStart = new Date(`${D}T09:00:00`)
  const dayEnd = new Date(`${D}T17:00:00`)

  it('TC-FB-01: no events returns full working day as one free block', () => {
    const blocks = computeFreeBlocks([], dayStart, dayEnd)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].durationMinutes).toBe(480) // 8 hours
    expect(blocks[0].start).toEqual(dayStart)
    expect(blocks[0].end).toEqual(dayEnd)
  })

  it('TC-FB-02: single event creates two free blocks (before + after)', () => {
    const events = [makeEvent('a', 'A', `${D}T12:00:00`, `${D}T13:00:00`)]
    const blocks = computeFreeBlocks(events, dayStart, dayEnd)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].durationMinutes).toBe(180) // 9-12
    expect(blocks[1].durationMinutes).toBe(240) // 13-17
  })

  it('TC-FB-03: back-to-back events leave no gap between them', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T12:00:00`),
      makeEvent('b', 'B', `${D}T12:00:00`, `${D}T17:00:00`),
    ]
    const blocks = computeFreeBlocks(events, dayStart, dayEnd)
    expect(blocks).toHaveLength(0)
  })

  it('TC-FB-04: gap at start of day detected', () => {
    const events = [makeEvent('a', 'A', `${D}T11:00:00`, `${D}T17:00:00`)]
    const blocks = computeFreeBlocks(events, dayStart, dayEnd)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].durationMinutes).toBe(120) // 9-11
  })

  it('TC-FB-05: gap at end of day detected', () => {
    const events = [makeEvent('a', 'A', `${D}T09:00:00`, `${D}T15:00:00`)]
    const blocks = computeFreeBlocks(events, dayStart, dayEnd)
    expect(blocks).toHaveLength(1)
    expect(blocks[0].durationMinutes).toBe(120) // 15-17
  })

  it('TC-FB-06: multiple events create gaps between them', () => {
    const events = [
      makeEvent('a', 'A', `${D}T09:00:00`, `${D}T10:00:00`),
      makeEvent('b', 'B', `${D}T11:00:00`, `${D}T12:00:00`),
      makeEvent('c', 'C', `${D}T14:00:00`, `${D}T15:00:00`),
    ]
    const blocks = computeFreeBlocks(events, dayStart, dayEnd)
    expect(blocks).toHaveLength(3)
    expect(blocks[0].durationMinutes).toBe(60)  // 10-11
    expect(blocks[1].durationMinutes).toBe(120) // 12-14
    expect(blocks[2].durationMinutes).toBe(120) // 15-17
  })
})
