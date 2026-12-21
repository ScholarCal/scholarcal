import { describe, expect, it } from 'vitest'
import { AvailabilityDataScope } from './availabilityScope'
import { SlotEvaluator } from '@/lib/agent/slotEvaluator'

const CANDIDATES = [
  { start: '2026-07-15T15:00:00.000Z', end: '2026-07-15T15:30:00.000Z' },
  { start: '2026-07-16T15:00:00.000Z', end: '2026-07-16T15:30:00.000Z' },
]

describe('AvailabilityDataScope', () => {
  it('TC-A2A-AV-01: excludes conflicted candidates and reports the unavailable count', () => {
    const evaluator = new SlotEvaluator([
      { title: 'Secret meeting', start_time: CANDIDATES[0].start, end_time: CANDIDATES[0].end } as never,
    ])
    const view = new AvailabilityDataScope(evaluator).query(CANDIDATES)

    expect(view.availableTimes).toHaveLength(1)
    expect(view.availableTimes[0]).toMatchObject({ start: CANDIDATES[1].start, end: CANDIDATES[1].end })
    expect(view.unavailableCandidateCount).toBe(1)
    expect(JSON.stringify(view)).not.toContain('Secret meeting')
  })

  it('TC-A2A-AV-02: reports zero unavailable when nothing conflicts', () => {
    const evaluator = new SlotEvaluator([])
    const view = new AvailabilityDataScope(evaluator).query(CANDIDATES)
    expect(view.availableTimes).toHaveLength(2)
    expect(view.unavailableCandidateCount).toBe(0)
  })
})
