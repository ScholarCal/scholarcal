import { describe, expect, it } from 'vitest'
import { STUDY_BUBBLE_FIRST_DELAY_MS, STUDY_BUBBLE_INTERVAL_MS, pickStudyBubble, rememberStudyBubble, studyBubbleDue, studyBubbleText } from './studyBubble'
import type { StudyCardDto } from './studySession'

const card = (key: string, extra: Partial<StudyCardDto> = {}): StudyCardDto => ({
  key, noteId: 'n', noteTitle: 'PHYS 211 — 11/14/2026', courseName: null, kind: 'definition', front: key, back: `${key} meaning`,
  status: 'scheduled', due_at: null, interval_days: 3, repetitions: 1, ...extra,
})

describe('robot study bubble (STD-007)', () => {
  it('TC-STD-007-04 states a fact, not a question and answer', () => {
    expect(studyBubbleText(card('k', { kind: 'formula', front: 'Kinetic energy', back: 'KE = ½ m v²' }))).toBe('💡 Kinetic energy: KE = ½ m v²')
    expect(studyBubbleText(card('k', { kind: 'formula', front: 'Newton’s second law: F = ?', back: 'F = ma' }))).toBe('💡 Newton’s second law: F = ma')
    expect(studyBubbleText(card('k', { kind: 'formula', front: 'F = ?', back: 'F = ma' }))).toBe('💡 F = ma')
    expect(studyBubbleText(card('k', { front: 'Entropy', back: 'a measure of disorder' }))).toBe('💡 Entropy: a measure of disorder')
    // A question prompt gives only its answer, with where it is from.
    expect(studyBubbleText(card('k', { kind: 'qa', front: 'What is a prior?', back: 'Belief before seeing the data.', noteTitle: 'Bayes’ theorem — 11/17/2026' })))
      .toBe('💡 Belief before seeing the data. (Bayes’ theorem — 11/17/2026)')
    expect([...studyBubbleText(card('k', { back: 'x'.repeat(400) }))].length).toBeLessThanOrEqual(112)
    expect(studyBubbleText(card('k', { kind: 'qa', front: 'Prior', back: 'Belief before seeing data. Bayes updates it. Then repeat.' }))).toBe('💡 Prior: Belief before seeing data.')
  })

  it('TC-STD-007-05 pops up every 45 minutes between 9:00 and 21:00, after a short first wait', () => {
    const day = (hour: number, minute = 0) => new Date(2026, 10, 21, hour, minute).getTime()
    const startedAt = day(8)
    expect(studyBubbleDue({ now: day(10), lastShownAt: null, startedAt })).toBe(true)
    expect(studyBubbleDue({ now: day(8, 30), lastShownAt: null, startedAt })).toBe(false)
    expect(studyBubbleDue({ now: day(22), lastShownAt: null, startedAt })).toBe(false)
    expect(studyBubbleDue({ now: day(10), lastShownAt: null, startedAt: day(10) - STUDY_BUBBLE_FIRST_DELAY_MS + 1 })).toBe(false)
    expect(studyBubbleDue({ now: day(10), lastShownAt: day(10) - STUDY_BUBBLE_INTERVAL_MS + 60_000, startedAt })).toBe(false)
    expect(studyBubbleDue({ now: day(10), lastShownAt: day(10) - STUDY_BUBBLE_INTERVAL_MS, startedAt })).toBe(true)
  })

  it('TC-STD-007-06 prefers facts that stand alone, due before new, and skips recent ones', () => {
    const cards = [
      card('q', { front: 'What is a prior?', status: 'due' }),
      card('a', { status: 'new' }),
      card('b', { status: 'due' }),
      card('c', { status: 'due' }),
    ]
    expect(pickStudyBubble(cards, [], 0)?.key).toBe('b')
    expect(pickStudyBubble(cards, ['b'], 0)?.key).toBe('c')
    expect(pickStudyBubble(cards, ['b', 'c'], 0)?.key).toBe('a')
    expect(pickStudyBubble([cards[0]], [], 0)?.key).toBe('q')
    expect(pickStudyBubble(cards, ['q', 'a', 'b', 'c'], 0)?.key).toBe('b')
    expect(pickStudyBubble([], [], 0)).toBeNull()
    expect(rememberStudyBubble(Array.from({ length: 50 }, (_, i) => `k${i}`), 'k3').at(-1)).toBe('k3')
    expect(rememberStudyBubble(Array.from({ length: 60 }, (_, i) => `k${i}`), 'new')).toHaveLength(50)
  })
})
