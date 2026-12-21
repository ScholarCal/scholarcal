import { describe, expect, it } from 'vitest'
import { inPrepNudgeWindow, prepKind, prepNudgeText, prepQuery, selectPrepEvents, validatePrepCards, type PrepSource } from './prepCards'

const now = Date.UTC(2026, 10, 19, 18, 0)
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
const event = (id: string, title: string, minutes: number, extra: object = {}) => ({ id, title, start_time: at(minutes), end_time: at(minutes + 60), status: 'confirmed', all_day: false, ...extra })

describe('prep cards (CMP-010)', () => {
  it('TC-CMP-PREP-01: picks exams, then meetings, then classes in the next day, skipping admin blocks and duplicates', () => {
    const events = [
      event('class', 'Intro Data Science Analytics', 120, { tags: ['ethan-fall-classes'] }),
      event('class-dup', 'Intro  data science analytics', 120, { tags: ['ethan-fall-classes'] }),
      event('meeting', 'COP 3035C LA Team Meeting (Tentative)', 300),
      event('exam', 'COP3410C Midterm 2', 600),
      event('agent', 'Agent: Scheduler — log outcomes, follow-ups', 60),
      event('biz', 'Biz: Calls + proposals', 90),
      event('bible', 'Young Adult Bible Study', 180),
      event('past', 'Final exam review', -30),
      event('allday', 'Quiz 4 [MAC2233 022 18509]', 200, { all_day: true }),
      event('later', 'CAP4773 Final', 26 * 60),
      event('cancelled', 'Advising with Golden', 45, { status: 'cancelled' }),
    ]
    expect(selectPrepEvents(events, now).map(({ event: picked, kind }) => [picked.id, kind])).toEqual([
      ['exam', 'exam'], ['meeting', 'meeting'], ['class', 'class'],
    ])
    expect(prepKind(event('x', 'Coffee with Golden', 10))).toBe('meeting')
    expect(prepKind(event('x', 'Lab 06 [COP3410C 001 20209]', 10))).toBe('class')
    expect(prepKind(event('x', 'Dinner', 10))).toBeNull()
  })

  it('TC-CMP-PREP-02: searches by title without Canvas section noise, plus course and attendees', () => {
    // The course code is kept from the Canvas brackets; the section numbers are dropped.
    expect(prepQuery(event('x', 'Quiz 3 [MAC2233 022 18509]', 10))).toBe('Quiz 3 MAC2233')
    expect(prepQuery(event('x', 'Midterm (Tentative)', 10, { course_context_code: 'COP3410C', attendees: ['Isaac Golden'] })))
      .toBe('Midterm COP3410C Isaac Golden')
  })

  it('TC-CMP-PREP-03: keeps only cited, grounded cards of at most 140 characters, four at most', () => {
    const sources: PrepSource[] = [
      { ref: 'N1', type: 'note', id: 'n1', title: 'Week 9 notes', text: 'A heap is a complete binary tree where each parent is no larger than its children. Heapify runs in linear time.', href: '/notes/n1' },
      { ref: 'N2', type: 'meeting_summary', id: 'm1', title: 'LA sync with Golden', text: 'Golden and Ethan agreed to grade lab 6 by Friday.', href: '/meetings/m1' },
    ]
    const cards = validatePrepCards({ cards: [
      { front: 'Heap property', back: 'Each parent is no larger than its children.', source: 'N1' },
      { front: 'Last time with Golden', back: 'You agreed to grade lab 6 by Friday.', source: '[N2]' },
      { front: 'Invented', back: 'Dijkstra uses a Fibonacci queue for speed.', source: 'N1' },
      { front: 'Uncited', back: 'Heapify runs in linear time.', source: 'N9' },
      { front: 'heap property', back: 'Duplicate front about each parent.', source: 'N1' },
      { front: 'Heapify cost', back: 'Heapify runs in linear time ' + 'because children '.repeat(12), source: 'N1' },
      { front: '', back: 'Heapify', source: 'N1' },
    ] }, sources)
    expect(cards.map((card) => card.front)).toEqual(['Heap property', 'Last time with Golden', 'Heapify cost'])
    expect(cards[1].source).toEqual({ ref: 'N2', type: 'meeting_summary', id: 'm1', title: 'LA sync with Golden', href: '/meetings/m1' })
    for (const card of cards) expect(card.front.length + card.back.length).toBeLessThanOrEqual(137)
    expect(cards[2].back.endsWith('…')).toBe(true)
    expect(validatePrepCards('not json', sources)).toEqual([])
    const many = Array.from({ length: 6 }, (_, i) => ({ front: 'Term ' + i, back: 'Heapify runs in linear time.', source: 'N1' }))
    expect(validatePrepCards({ cards: many }, sources)).toHaveLength(4)
  })

  it('TC-CMP-PREP-04: nudges 30–60 minutes before the event with a short bubble', () => {
    expect(inPrepNudgeWindow(now + 45 * 60_000, now)).toBe(true)
    expect(inPrepNudgeWindow(now + 20 * 60_000, now)).toBe(false)
    expect(inPrepNudgeWindow(now + 70 * 60_000, now)).toBe(false)
    expect(prepNudgeText(event('e', 'COP3410C Midterm 2', 45), 'exam', 3, now)).toBe('Exam in 45 min — 3 quick cards')
    expect(prepNudgeText(event('e', 'Advising with Golden', 40), 'meeting', 1, now)).toBe('Advising with Golden in 40 min — 1 quick card')
  })
})
