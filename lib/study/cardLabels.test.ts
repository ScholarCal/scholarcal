import { describe, expect, it } from 'vitest'
import { FakeDb } from '@/lib/knowledge/testFakeDb'
import { cardSourceLabel, eventAt, isPlaceholderTitle } from './cardLabels'
import { getStudyDeck } from './studyDeck'

describe('card labels (STD-008)', () => {
  it('TC-STD-008-01 recognises placeholder titles and leaves typed titles alone', () => {
    for (const title of ['Meeting', 'Meeting notes', 'Meeting — 11/3/2026', 'Meeting 8/31/2026, 11:05:06 AM', 'Untitled note', '11/3/2026', '']) {
      expect(isPlaceholderTitle(title)).toBe(true)
    }
    for (const title of ['Meeting with Dana about the budget', 'MATH 221 · Lecture 5', 'Thermo review']) {
      expect(isPlaceholderTitle(title)).toBe(false)
    }
  })

  it('TC-STD-008-02 labels a placeholder by the calendar event, then the headline, then the course, keeping the date', () => {
    expect(cardSourceLabel({ noteTitle: 'Thermo review', eventTitle: 'MATH 221' })).toBe('Thermo review')
    expect(cardSourceLabel({ noteTitle: 'Meeting — 11/3/2026', eventTitle: 'MATH 221 Lecture', headline: 'Compound interest formulas' })).toBe('MATH 221 Lecture — 11/3/2026')
    expect(cardSourceLabel({ noteTitle: 'Meeting — 11/3/2026', headline: 'Compound interest formulas' })).toBe('Compound interest formulas — 11/3/2026')
    // A headline that is really the first thing somebody said is not a label.
    expect(cardSourceLabel({ noteTitle: 'Meeting — 11/3/2026', headline: 'So. When we talk about it. The fir', courseName: 'FIN 300' })).toBe('FIN 300 — 11/3/2026')
    expect(cardSourceLabel({ noteTitle: 'Meeting', occurredAt: '2026-11-03T15:00:00Z', courseName: 'FIN 300' })).toBe('FIN 300 — 11/3/2026')
    expect(cardSourceLabel({ noteTitle: 'Meeting — 11/3/2026' })).toBe('Meeting — 11/3/2026')
  })

  it('TC-STD-008-03 picks the timed event running when the recording started', () => {
    const events = [
      { title: 'All day thing', start: '2026-11-03T00:00:00Z', end: '2026-11-04T00:00:00Z', allDay: true },
      { title: 'Office hours', start: '2026-11-03T13:00:00Z', end: '2026-11-03T16:00:00Z' },
      { title: 'MATH 221', start: '2026-11-03T15:00:00Z', end: '2026-11-03T16:00:00Z' },
      { title: 'Later', start: '2026-11-03T17:00:00Z', end: '2026-11-03T18:00:00Z' },
    ]
    expect(eventAt(events, '2026-11-03T15:03:00Z')?.title).toBe('MATH 221')
    expect(eventAt(events, '2026-11-03T14:55:00Z')?.title).toBe('MATH 221')
    expect(eventAt(events, '2026-11-03T13:30:00Z')?.title).toBe('Office hours')
    expect(eventAt(events, '2026-11-03T19:00:00Z')).toBeNull()
    expect(eventAt(events, null)).toBeNull()
  })

  it('TC-STD-008-04 the deck labels cards from placeholder meeting notes without renaming the note', async () => {
    const owner = '00000000-0000-4000-8000-000000000001'
    const db = new FakeDb({
      notes: [
        { id: '10000000-0000-4000-8000-0000000000a1', user_id: owner, title: 'Meeting — 11/3/2026', meeting_id: 'm1', occurred_at: '2026-11-03T15:02:00Z', course_name: null, content_markdown: 'Interest :: money paid for borrowing money', plain_text: '', deleted_at: null, archived_at: null, sort_at: '2026-11-03T15:02:00Z' },
        { id: '10000000-0000-4000-8000-0000000000a2', user_id: owner, title: 'Meeting — 11/4/2026', meeting_id: 'm2', occurred_at: '2026-11-04T15:02:00Z', course_name: null, content_markdown: 'Principal :: the amount borrowed', plain_text: '', deleted_at: null, archived_at: null, sort_at: '2026-11-04T15:02:00Z' },
      ],
      meeting_sessions: [{ id: 'm1', user_id: owner, started_at: '2026-11-03T15:02:00Z' }, { id: 'm2', user_id: owner, started_at: '2026-11-04T15:02:00Z' }],
      meeting_summaries: [{ meeting_id: 'm2', user_id: owner, headline: 'Loan basics', updated_at: '2026-11-04T16:00:00Z' }],
      user_events: [{ id: 'e1', user_id: owner, title: 'FIN 300 Lecture', start_time: '2026-11-03T15:00:00Z', end_time: '2026-11-03T16:15:00Z', all_day: false }],
      external_events: [],
    })
    const deck = await getStudyDeck({ db, userId: owner, mode: 'all', now: new Date('2026-11-05T00:00:00Z') })
    expect(Object.fromEntries(deck.cards.map((card) => [card.front, card.noteTitle]))).toEqual({
      Interest: 'FIN 300 Lecture — 11/3/2026',
      Principal: 'Loan basics — 11/4/2026',
    })
    expect(db.rows('notes').map((row) => row.title)).toEqual(['Meeting — 11/3/2026', 'Meeting — 11/4/2026'])
  })
})
