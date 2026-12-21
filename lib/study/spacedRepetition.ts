/**
 * STD-003: SM-2 scheduling for flashcard reviews. Pure, so the route, the
 * study queue and the nudge sweep all agree on what "due" means.
 */

export const REVIEW_GRADES = ['again', 'hard', 'good', 'easy'] as const
export type ReviewGrade = (typeof REVIEW_GRADES)[number]

export type ReviewState = {
  ease: number
  intervalDays: number
  repetitions: number
  lapses: number
  dueAt: string
  lastReviewedAt: string | null
}

export const DEFAULT_EASE = 2.5
export const MIN_EASE = 1.3
/** Matches the `study_card_reviews.ease` check constraint. */
export const MAX_EASE = 5
export const MAX_INTERVAL_DAYS = 365
export const RELEARN_MINUTES = 10

const DAY_MS = 86_400_000

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

export function nextReviewState(previous: ReviewState | null, grade: ReviewGrade, now: Date): ReviewState {
  const ease = previous?.ease ?? DEFAULT_EASE
  const interval = previous?.intervalDays ?? 0
  const repetitions = previous?.repetitions ?? 0
  const lapses = previous?.lapses ?? 0
  const reviewedAt = now.toISOString()

  if (grade === 'again') {
    return {
      ease: round2(Math.max(MIN_EASE, ease - 0.2)),
      intervalDays: 0,
      repetitions: 0,
      lapses: lapses + 1,
      dueAt: new Date(now.getTime() + RELEARN_MINUTES * 60_000).toISOString(),
      lastReviewedAt: reviewedAt,
    }
  }

  let nextEase = ease
  let nextInterval: number
  if (grade === 'hard') {
    nextEase = Math.max(MIN_EASE, ease - 0.15)
    nextInterval = Math.max(1, Math.round(interval * 1.2))
  } else if (grade === 'good') {
    nextInterval = repetitions === 0 ? 1 : repetitions === 1 ? 3 : Math.round(Math.max(1, interval) * ease)
  } else {
    nextEase = Math.min(MAX_EASE, ease + 0.15)
    nextInterval = repetitions === 0 ? 4 : Math.round(Math.max(1, interval) * ease * 1.3)
  }
  nextInterval = Math.min(MAX_INTERVAL_DAYS, Math.max(1, nextInterval))

  return {
    ease: round2(nextEase),
    intervalDays: nextInterval,
    repetitions: repetitions + 1,
    lapses,
    dueAt: new Date(now.getTime() + nextInterval * DAY_MS).toISOString(),
    lastReviewedAt: reviewedAt,
  }
}

export function isDue(state: Pick<ReviewState, 'dueAt'>, now: Date): boolean {
  const due = Date.parse(state.dueAt)
  return Number.isFinite(due) && due <= now.getTime()
}

export type QueuedCard<C> = { card: C; status: 'due' | 'new' | 'scheduled'; state: ReviewState | null }

export const NEW_CARDS_PER_SESSION = 10

/**
 * STD-002 due queue: cards due now (most overdue first), then up to
 * `newLimit` never-reviewed cards in the order given (newest notes first).
 */
export function buildStudyQueue<C extends { key: string }>({
  cards,
  states,
  now,
  newLimit = NEW_CARDS_PER_SESSION,
}: {
  cards: C[]
  states: Map<string, ReviewState>
  now: Date
  newLimit?: number
}): { queue: QueuedCard<C>[]; dueCount: number; newCount: number } {
  const due: QueuedCard<C>[] = []
  const fresh: QueuedCard<C>[] = []
  for (const card of cards) {
    const state = states.get(card.key) ?? null
    if (!state) fresh.push({ card, status: 'new', state: null })
    else if (isDue(state, now)) due.push({ card, status: 'due', state })
  }
  due.sort((a, b) => Date.parse(a.state!.dueAt) - Date.parse(b.state!.dueAt))
  return {
    queue: [...due, ...fresh.slice(0, Math.max(0, newLimit))],
    dueCount: due.length,
    newCount: fresh.length,
  }
}

/** Annotate a list (e.g. search results) with each card's review status. */
export function withReviewStatus<C extends { key: string }>(
  cards: C[],
  states: Map<string, ReviewState>,
  now: Date,
): QueuedCard<C>[] {
  return cards.map((card) => {
    const state = states.get(card.key) ?? null
    return { card, state, status: !state ? 'new' : isDue(state, now) ? 'due' : 'scheduled' }
  })
}
