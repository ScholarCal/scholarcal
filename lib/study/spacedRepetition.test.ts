import { describe, expect, it } from 'vitest'
import { buildStudyQueue, isDue, nextReviewState, withReviewStatus, type ReviewState } from './spacedRepetition'

const NOW = new Date('2026-11-20T15:00:00.000Z')
const DAY = 86_400_000
const days = (iso: string) => Math.round((Date.parse(iso) - NOW.getTime()) / DAY)

describe('nextReviewState (STD-003)', () => {
  it('TC-STD-003-01 good walks 1 day, 3 days, then interval x ease', () => {
    const first = nextReviewState(null, 'good', NOW)
    expect([first.intervalDays, first.repetitions, first.ease, days(first.dueAt)]).toEqual([1, 1, 2.5, 1])
    const second = nextReviewState(first, 'good', NOW)
    expect(second.intervalDays).toBe(3)
    const third = nextReviewState(second, 'good', NOW)
    expect(third.intervalDays).toBe(8)
    expect(third.repetitions).toBe(3)
  })

  it('TC-STD-003-02 again relearns in 10 minutes, counts a lapse and lowers ease to a 1.3 floor', () => {
    const lapsed = nextReviewState({ ease: 1.4, intervalDays: 20, repetitions: 5, lapses: 1, dueAt: NOW.toISOString(), lastReviewedAt: null }, 'again', NOW)
    expect(lapsed).toMatchObject({ ease: 1.3, intervalDays: 0, repetitions: 0, lapses: 2 })
    expect(Date.parse(lapsed.dueAt) - NOW.getTime()).toBe(10 * 60_000)
  })

  it('TC-STD-003-03 hard grows 1.2x (at least a day) and lowers ease; easy starts at 4 days and raises ease', () => {
    const base: ReviewState = { ease: 2.5, intervalDays: 10, repetitions: 3, lapses: 0, dueAt: NOW.toISOString(), lastReviewedAt: null }
    expect(nextReviewState(base, 'hard', NOW)).toMatchObject({ intervalDays: 12, ease: 2.35 })
    expect(nextReviewState(null, 'hard', NOW).intervalDays).toBe(1)
    expect(nextReviewState(null, 'easy', NOW)).toMatchObject({ intervalDays: 4, ease: 2.65 })
    expect(nextReviewState(base, 'easy', NOW).intervalDays).toBe(33)
  })

  it('TC-STD-003-04 caps intervals at a year', () => {
    const state: ReviewState = { ease: 3, intervalDays: 300, repetitions: 9, lapses: 0, dueAt: NOW.toISOString(), lastReviewedAt: null }
    expect(nextReviewState(state, 'easy', NOW).intervalDays).toBe(365)
  })

  it('TC-STD-003-07 never raises ease above 5, the stored check constraint', () => {
    const state: ReviewState = { ease: 4.9, intervalDays: 30, repetitions: 16, lapses: 0, dueAt: NOW.toISOString(), lastReviewedAt: null }
    expect(nextReviewState(state, 'easy', NOW).ease).toBe(5)
    expect(nextReviewState({ ...state, ease: 5 }, 'easy', NOW).ease).toBe(5)
  })
})

describe('buildStudyQueue (STD-002)', () => {
  const state = (dueAt: string): ReviewState => ({ ease: 2.5, intervalDays: 1, repetitions: 1, lapses: 0, dueAt, lastReviewedAt: null })
  const cards = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key }))
  const states = new Map([
    ['a', state('2026-11-20T14:00:00.000Z')],
    ['b', state('2026-11-18T00:00:00.000Z')],
    ['c', state('2026-11-25T00:00:00.000Z')],
  ])

  it('TC-STD-002-03 puts the most overdue first, then new cards up to the limit, never future cards', () => {
    const { queue, dueCount, newCount } = buildStudyQueue({ cards, states, now: NOW, newLimit: 1 })
    expect(queue.map((entry) => [entry.card.key, entry.status])).toEqual([['b', 'due'], ['a', 'due'], ['d', 'new']])
    expect([dueCount, newCount]).toEqual([2, 2])
  })

  it('TC-STD-002-04 labels search results with their status', () => {
    expect(withReviewStatus(cards, states, NOW).map((entry) => entry.status)).toEqual(['due', 'due', 'scheduled', 'new', 'new'])
    expect(isDue({ dueAt: 'not a date' }, NOW)).toBe(false)
  })
})
