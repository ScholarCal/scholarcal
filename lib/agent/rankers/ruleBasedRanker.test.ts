import { describe, expect, it } from 'vitest'
import { AvailabilityProfile } from '../availabilityProfile'
import { RuleBasedRanker } from './ruleBasedRanker'

const WINDOW = { start: '2026-08-03T00:00:00.000Z', end: '2026-08-05T00:00:00.000Z' }

function ranker(busy: Array<{ start: string; end: string; allDay?: boolean }>) {
  return new RuleBasedRanker(new AvailabilityProfile({
    timezone: 'UTC',
    window: WINDOW,
    busy,
    generatedAt: '2026-08-03T00:00:00.000Z',
  }))
}

const CLEAR = { start: '2026-08-04T10:00:00.000Z', end: '2026-08-04T11:00:00.000Z' }
const CONFLICTING = { start: '2026-08-03T14:30:00.000Z', end: '2026-08-03T15:30:00.000Z' }
const BACK_TO_BACK = { start: '2026-08-03T15:00:00.000Z', end: '2026-08-03T16:00:00.000Z' }
const MIDNIGHT = { start: '2026-08-04T03:00:00.000Z', end: '2026-08-04T04:00:00.000Z' }

const BUSY = [{ start: '2026-08-03T14:00:00.000Z', end: '2026-08-03T15:00:00.000Z' }]

describe('RuleBasedRanker hard constraints', () => {
  it('TC-RR-01: a conflicting slot is illegal and scores zero', () => {
    const [ranking] = ranker(BUSY).rankWithReasons([CONFLICTING])

    expect(ranking.violations).toContain('conflict')
    expect(ranking.legal).toBe(false)
    expect(ranking.score).toBe(0)
  })

  it('TC-RR-02: a conflicting slot is not also reported as a buffer violation', () => {
    const [ranking] = ranker(BUSY).rankWithReasons([CONFLICTING])

    expect(ranking.violations).toEqual(['conflict'])
  })

  it('TC-RR-03: back-to-back is illegal on the buffer alone', () => {
    const [ranking] = ranker(BUSY).rankWithReasons([BACK_TO_BACK])

    expect(ranking.hasConflict).toBe(false)
    expect(ranking.violations).toEqual(['buffer'])
    expect(ranking.legal).toBe(false)
  })

  it('TC-RR-04: a 3am slot is illegal even with a completely empty calendar', () => {
    const [ranking] = ranker([]).rankWithReasons([MIDNIGHT])

    expect(ranking.violations).toEqual(['outside_working_hours'])
    expect(ranking.legal).toBe(false)
  })

  it('TC-RR-05: legalSlots excludes every hard violation and keeps the clear one', () => {
    const legal = ranker(BUSY).legalSlots([CONFLICTING, BACK_TO_BACK, MIDNIGHT, CLEAR])

    expect(legal).toEqual([CLEAR])
  })

  it('TC-RR-06: an empty legal set is returned rather than a least-bad guess', () => {
    expect(ranker(BUSY).legalSlots([CONFLICTING, BACK_TO_BACK, MIDNIGHT])).toEqual([])
  })
})

describe('RuleBasedRanker soft constraints', () => {
  it('TC-RR-07: exceeding the daily cap penalizes but stays legal', () => {
    // 7h committed on Aug 3; a 2h slot pushes past the 8h cap.
    const subject = ranker([{ start: '2026-08-03T09:00:00.000Z', end: '2026-08-03T16:00:00.000Z' }])
    const capped = { start: '2026-08-03T17:00:00.000Z', end: '2026-08-03T19:00:00.000Z' }

    const [ranking] = subject.rankWithReasons([capped])

    expect(ranking.violations).toEqual(['daily_cap'])
    expect(ranking.legal).toBe(true)
    expect(ranking.score).toBeGreaterThan(0)
  })

  it('TC-RR-08: a capped day ranks below a clear one', () => {
    const subject = ranker([{ start: '2026-08-03T09:00:00.000Z', end: '2026-08-03T16:00:00.000Z' }])
    const capped = { start: '2026-08-03T17:00:00.000Z', end: '2026-08-03T19:00:00.000Z' }

    const ranked = subject.rankWithReasons([capped, CLEAR])

    expect(ranked[0].slot).toEqual(CLEAR)
    expect(ranked[1].slot).toEqual(capped)
  })
})

describe('RuleBasedRanker as a SlotRanker', () => {
  it('TC-RR-09: satisfies the base contract so the A2A availability scope stays preference-aware', () => {
    const ranked = ranker(BUSY).rank([CLEAR, BACK_TO_BACK])

    expect(ranked.every((entry) => 'slot' in entry && 'score' in entry && 'hasConflict' in entry)).toBe(true)
    // The buffer violation is invisible to the narrow contract but still scored out.
    expect(ranked.find((entry) => entry.slot.start === BACK_TO_BACK.start)!.score).toBe(0)
  })

  it('TC-RR-10: inherits the privacy invariant — busy windows carry no event detail', () => {
    const subject = ranker(BUSY)

    expect(JSON.stringify(subject.getBusyWindows())).toBe(
      JSON.stringify([{ start: '2026-08-03T14:00:00.000Z', end: '2026-08-03T15:00:00.000Z' }]),
    )
  })

  it('TC-RR-11: bestSlot never returns a slot the rules made illegal', () => {
    expect(ranker(BUSY).bestSlot([CONFLICTING, BACK_TO_BACK, MIDNIGHT])).toBeNull()
    expect(ranker(BUSY).bestSlot([BACK_TO_BACK, CLEAR])!.slot).toEqual(CLEAR)
  })
})
