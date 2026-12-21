import type { CompanionFlashcard } from '@/lib/companion/flashcardDecks'

export type CardMark = 'got-it' | 'missed'
export type DeckProgress = { cardId: string | null; marks: Record<string, CardMark> }

export function deckProgressKey(userId: string, deckId: string) {
  return `companion.deck-progress.${userId}.${deckId}`
}

export function readDeckProgress(raw: string | null, cards: CompanionFlashcard[]): DeckProgress {
  try {
    const value = JSON.parse(raw ?? 'null')
    const ids = new Set(cards.map((card) => card.id))
    const marks = Object.fromEntries(Object.entries(value?.marks ?? {})
      .filter(([id, mark]) => ids.has(id) && (mark === 'got-it' || mark === 'missed'))) as DeckProgress['marks']
    return { cardId: ids.has(value?.cardId) ? value.cardId : null, marks }
  } catch {
    return { cardId: null, marks: {} }
  }
}

export function shuffledCardIds(cards: CompanionFlashcard[], random = Math.random) {
  const ids = cards.map((card) => card.id)
  for (let index = ids.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    const current = ids[index]
    ids[index] = ids[swap]
    ids[swap] = current
  }
  return ids
}

export function reviewCards(cards: CompanionFlashcard[], progress: DeckProgress, topic: string | null,
  missedOnly: boolean, order: string[] | null) {
  const byId = new Map(cards.map((card) => [card.id, card]))
  const ordered = order ? order.flatMap((id) => byId.get(id) ?? []) : cards
  const visible = ordered.filter((card) =>
    (topic === null || (card.topic ?? '') === topic) && (!missedOnly || progress.marks[card.id] === 'missed'))
  const index = Math.max(0, visible.findIndex((card) => card.id === progress.cardId))
  return { visible, index }
}
