/**
 * STD-006: the client-side study session shared by the web Notes workspace
 * and the iOS/Android app. Pure, so both clients behave the same.
 */
import type { ReviewGrade } from './spacedRepetition'

export type StudyCardDto = {
  key: string
  noteId: string
  noteTitle: string
  courseName: string | null
  kind: 'qa' | 'definition' | 'question' | 'heading' | 'formula'
  front: string
  back: string
  status: 'due' | 'new' | 'scheduled'
  due_at: string | null
  interval_days: number | null
  repetitions: number
}

export type StudyDeckDto = {
  mode: 'due' | 'search' | 'all'
  query: string | null
  cards: StudyCardDto[]
  due_count: number
  new_count: number
  total_cards: number
}

export type StudySession = {
  cards: StudyCardDto[]
  index: number
  revealed: boolean
  reviewed: number
}

export function startSession(cards: StudyCardDto[]): StudySession {
  return { cards, index: 0, revealed: false, reviewed: 0 }
}

export function currentCard(session: StudySession): StudyCardDto | null {
  return session.cards[session.index] ?? null
}

export function reveal(session: StudySession): StudySession {
  return { ...session, revealed: true }
}

/**
 * After a grade: "again" sends the card to the back of this session so it
 * comes round once more; anything else moves on.
 */
export function afterGrade(session: StudySession, grade: ReviewGrade): StudySession {
  const card = currentCard(session)
  if (!card) return session
  const cards = grade === 'again' ? [...session.cards, { ...card, status: 'due' as const }] : session.cards
  return { cards, index: session.index + 1, revealed: false, reviewed: session.reviewed + 1 }
}

/**
 * Move on without grading (a swipe left or Skip). The card stays unreviewed,
 * so it is still due or new next time. Past the last card the session ends.
 */
export function skip(session: StudySession): StudySession {
  if (!currentCard(session)) return session
  return { ...session, index: session.index + 1, revealed: false }
}

/** Go back one card (a swipe right), showing its answer again. */
export function previous(session: StudySession): StudySession {
  if (session.index <= 0) return session
  return { ...session, index: session.index - 1, revealed: true }
}

/**
 * Sends reviews one at a time per card. A card graded Again comes round in
 * the same session, and two saves of one card in flight could both read the
 * old state and lose a grade, so each waits for the previous save of that
 * card to settle (success or failure) before it starts.
 */
export function createReviewQueue() {
  const tails = new Map<string, Promise<unknown>>()
  return function enqueue<T>(cardKey: string, task: () => Promise<T>): Promise<T> {
    const previous = tails.get(cardKey) ?? Promise.resolve()
    const next = previous.then(task, task)
    const tail = next.then(() => undefined, () => undefined)
    tails.set(cardKey, tail)
    void tail.then(() => { if (tails.get(cardKey) === tail) tails.delete(cardKey) })
    return next
  }
}

export function remaining(session: StudySession): number {
  return Math.max(0, session.cards.length - session.index)
}

/** Label a card's prompt type for the front of the card. */
export function cardHint(card: Pick<StudyCardDto, 'kind'>): string {
  switch (card.kind) {
    case 'definition': return 'Define'
    case 'heading': return 'Explain'
    case 'formula': return 'Formula'
    default: return 'Answer'
  }
}

export const GRADE_BUTTONS: ReadonlyArray<{ grade: ReviewGrade; label: string; hint: string }> = [
  { grade: 'again', label: 'Again', hint: '10 min' },
  { grade: 'hard', label: 'Hard', hint: 'sooner' },
  { grade: 'good', label: 'Good', hint: 'on time' },
  { grade: 'easy', label: 'Easy', hint: 'later' },
]

export function studyCardsPath({ query, mode }: { query?: string; mode?: 'due' | 'all' }): string {
  const params = new URLSearchParams()
  const q = query?.trim()
  if (q) params.set('q', q)
  else if (mode) params.set('mode', mode)
  params.set('limit', '50')
  return `/api/study/cards?${params.toString()}`
}
