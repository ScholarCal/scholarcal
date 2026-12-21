import { describe, expect, it } from 'vitest'
import { generateStudyBlocks } from './studyPlanner'

const PREFS = {
  quietHoursStart: 22,
  quietHoursEnd: 8,
  maxDailyStudyHours: 6,
  preferredBlockMinutes: 60,
  bufferMinutes: 15,
}
const NOW = new Date('2026-03-01T10:00:00Z')
const DUE = new Date('2026-03-04T12:00:00Z')

// The pre-sweep implementation: step 15 minutes at a time and rescan every event.
// The merged-interval jump must pick exactly the same slots.
function naiveFirstFree(events: Array<{ start_time: string; end_time: string }>, from: Date, minutes: number, bufferMs: number) {
  let cursor = from.getTime()
  const len = minutes * 60_000
  for (;;) {
    const clash = events.some((ev) => cursor < new Date(ev.end_time).getTime() + bufferMs && cursor + len > new Date(ev.start_time).getTime() - bufferMs)
    if (!clash) return cursor
    cursor += 15 * 60_000
  }
}

describe('generateStudyBlocks busy-interval sweep', () => {
  it('skips unsorted, overlapping and duplicate events the same way a step-by-step scan would', () => {
    const events = [
      { start_time: '2026-03-03T14:00:00Z', end_time: '2026-03-03T16:00:00Z' },
      { start_time: '2026-03-03T09:00:00Z', end_time: '2026-03-03T11:30:00Z' },
      { start_time: '2026-03-03T09:00:00Z', end_time: '2026-03-03T11:30:00Z' },
      { start_time: '2026-03-03T10:00:00Z', end_time: '2026-03-03T13:00:00Z' },
    ]
    const blocks = generateStudyBlocks({ dueDate: DUE, estimatedHours: 1, existingEvents: events, preferences: PREFS, now: NOW })
    expect(blocks).toHaveLength(1)

    const start = new Date(blocks[0].start_time_iso).getTime()
    const end = new Date(blocks[0].end_time_iso).getTime()
    const bufferMs = 15 * 60_000
    for (const ev of events) {
      const clash = start < new Date(ev.end_time).getTime() + bufferMs && end > new Date(ev.start_time).getTime() - bufferMs
      expect(clash).toBe(false)
    }
    // Earliest legal slot on the same 15-minute grid.
    const earliest = naiveFirstFree(events, new Date('2026-03-02T12:00:00Z'), 60, bufferMs)
    expect(start).toBe(earliest)
  })

  it('ignores events with unparseable times instead of blocking everything', () => {
    const blocks = generateStudyBlocks({
      dueDate: DUE,
      estimatedHours: 1,
      existingEvents: [{ start_time: 'garbage', end_time: 'garbage' }],
      preferences: PREFS,
      now: NOW,
    })
    expect(blocks).toHaveLength(1)
  })
})
