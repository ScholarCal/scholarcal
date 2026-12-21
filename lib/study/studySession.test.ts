import { describe, expect, it } from 'vitest'
import { afterGrade, cardHint, createReviewQueue, currentCard, previous, remaining, reveal, skip, startSession, studyCardsPath, type StudyCardDto } from './studySession'

const card = (key: string): StudyCardDto => ({
  key, noteId: 'n', noteTitle: 'T', courseName: null, kind: 'definition', front: key, back: `${key} back`,
  status: 'new', due_at: null, interval_days: null, repetitions: 0,
})

describe('study session (STD-006)', () => {
  it('TC-STD-006-01 reveals, advances on a grade and brings "again" cards round once more', () => {
    let session = startSession([card('a'), card('b')])
    expect(session.revealed).toBe(false)
    session = reveal(session)
    expect(session.revealed).toBe(true)
    session = afterGrade(session, 'again')
    expect([currentCard(session)?.key, session.revealed, remaining(session), session.reviewed]).toEqual(['b', false, 2, 1])
    session = afterGrade(session, 'good')
    expect(currentCard(session)).toMatchObject({ key: 'a', status: 'due' })
    session = afterGrade(session, 'easy')
    expect([currentCard(session), remaining(session), session.reviewed]).toEqual([null, 0, 3])
    expect(afterGrade(session, 'good')).toBe(session)
  })

  it('TC-STD-006-02 builds the cards URL for search and the due queue', () => {
    expect(studyCardsPath({ query: ' entropy ' })).toBe('/api/study/cards?q=entropy&limit=50')
    expect(studyCardsPath({ mode: 'due' })).toBe('/api/study/cards?mode=due&limit=50')
    expect(cardHint({ kind: 'heading' })).toBe('Explain')
  })

  it('TC-STD-006-03 skip moves on without grading and previous goes back with the answer shown', () => {
    let session = reveal(startSession([card('a'), card('b')]))
    session = skip(session)
    expect([currentCard(session)?.key, session.revealed, session.reviewed]).toEqual(['b', false, 0])
    session = previous(session)
    expect([currentCard(session)?.key, session.revealed]).toEqual(['a', true])
    expect(previous(session)).toBe(session)
    session = skip(skip(session))
    expect([currentCard(session), remaining(session)]).toEqual([null, 0])
    expect(skip(session)).toBe(session)
  })

  it('TC-STD-006-07 saves one card\'s reviews one at a time, even after a failure, while other cards go in parallel', async () => {
    const enqueue = createReviewQueue()
    const log: string[] = []
    let releaseFirst!: () => void
    const first = enqueue('a', () => new Promise<void>((_, reject) => { releaseFirst = () => { log.push('a1 done'); reject(new Error('fail')) } }))
    const second = enqueue('a', async () => { log.push('a2 start') })
    const other = enqueue('b', async () => { log.push('b start') })
    await other
    expect(log).toEqual(['b start'])
    releaseFirst()
    await expect(first).rejects.toThrow('fail')
    await second
    expect(log).toEqual(['b start', 'a1 done', 'a2 start'])
  })
})
