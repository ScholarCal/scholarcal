import { describe, expect, it } from 'vitest'
import { SlotEvaluator, toBusyWindows, defaultScoreSlot } from './slotEvaluator'
import { asRedactionPolicy } from '@/lib/privacy/dataScope'

const CANDIDATES = [
  { start: '2026-07-15T15:00:00.000Z', end: '2026-07-15T15:30:00.000Z' },
  { start: '2026-07-16T15:00:00.000Z', end: '2026-07-16T15:30:00.000Z' },
]

describe('toBusyWindows (privacy boundary)', () => {
  it('TC-SE-01: keeps only start/end, dropping all event details', () => {
    const windows = toBusyWindows([
      { title: 'Therapy', location: 'Clinic', start_time: '2026-07-15T15:00:00Z', end_time: '2026-07-15T16:00:00Z' } as never,
    ])
    expect(windows).toEqual([{ start: '2026-07-15T15:00:00.000Z', end: '2026-07-15T16:00:00.000Z' }])
    expect(JSON.stringify(windows)).not.toContain('Therapy')
    expect(JSON.stringify(windows)).not.toContain('Clinic')
  })

  it('TC-SE-02: skips malformed or null times', () => {
    expect(toBusyWindows([
      { start_time: null, end_time: '2026-07-15T16:00:00Z' },
      { start_time: 'nope', end_time: 'nope' },
    ])).toEqual([])
  })
})

describe('SlotEvaluator', () => {
  it('TC-SE-03: never exposes event details, only busy windows', () => {
    const evaluator = new SlotEvaluator([
      { title: 'Secret 1:1', start_time: '2026-07-15T15:00:00Z', end_time: '2026-07-15T15:30:00Z' } as never,
    ])
    const dump = JSON.stringify(evaluator.getBusyWindows())
    expect(dump).not.toContain('Secret')
    expect(evaluator.getBusyWindows()).toHaveLength(1)
  })

  it('TC-SE-04: flags conflicting slots and scores them 0', () => {
    const evaluator = new SlotEvaluator([
      { start_time: '2026-07-15T15:00:00Z', end_time: '2026-07-15T16:00:00Z' },
    ])
    const ranked = evaluator.rank(CANDIDATES)
    const conflicting = ranked.find((r) => r.slot.start === CANDIDATES[0].start)!
    const free = ranked.find((r) => r.slot.start === CANDIDATES[1].start)!
    expect(conflicting.hasConflict).toBe(true)
    expect(conflicting.score).toBe(0)
    expect(free.hasConflict).toBe(false)
    expect(free.score).toBeGreaterThan(0)
  })

  it('TC-SE-05: ranks lighter days above heavier ones', () => {
    const evaluator = new SlotEvaluator([
      // Jul 16 loaded with 4h of meetings; Jul 15 empty
      { start_time: '2026-07-16T09:00:00Z', end_time: '2026-07-16T13:00:00Z' },
    ])
    const ranked = evaluator.rank(CANDIDATES)
    // Jul 15 (empty day) should outrank Jul 16 (loaded day)
    expect(ranked[0].slot.start).toBe('2026-07-15T15:00:00.000Z')
  })

  it('TC-SE-06: bestSlot returns the top conflict-free option, or null', () => {
    const busy = new SlotEvaluator(
      CANDIDATES.map((c) => ({ start_time: c.start, end_time: c.end })),
    )
    expect(busy.bestSlot(CANDIDATES)).toBeNull()

    const free = new SlotEvaluator([])
    expect(free.bestSlot(CANDIDATES)?.slot).toEqual(CANDIDATES[0])
  })

  it('TC-SE-07: accepts a custom scoring strategy (polymorphism)', () => {
    const preferSecond: typeof defaultScoreSlot = ({ slot, hasConflict }) =>
      hasConflict ? 0 : slot.start.startsWith('2026-07-16') ? 1 : 0.5
    const evaluator = new SlotEvaluator([], { scoreSlot: preferSecond })
    expect(evaluator.rank(CANDIDATES)[0].slot.start).toBe('2026-07-16T15:00:00.000Z')
  })

  it('TC-SE-08: accepts a custom redaction policy (polymorphism)', () => {
    const alwaysEmpty = asRedactionPolicy(() => [])
    const evaluator = new SlotEvaluator(
      [{ start_time: '2026-07-15T15:00:00Z', end_time: '2026-07-15T16:00:00Z' }],
      { redaction: alwaysEmpty },
    )
    expect(evaluator.getBusyWindows()).toEqual([])
    const conflicting = evaluator.rank(CANDIDATES).find((r) => r.slot.start === CANDIDATES[0].start)!
    expect(conflicting.hasConflict).toBe(false)
  })
})
