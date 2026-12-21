import { describe, expect, it } from 'vitest'
import { deckProgressKey, readDeckProgress, reviewCards, shuffledCardIds } from './deckReview'
import type { CompanionFlashcard } from '@/lib/companion/flashcardDecks'

const cards: CompanionFlashcard[] = [
  { id: 'a', q: 'Array?', a: 'Indexed collection', topic: 'Structures' },
  { id: 'b', q: 'Queue?', a: 'FIFO', topic: 'Structures' },
  { id: 'c', q: 'Merge sort?', a: 'O(n log n)', topic: 'Algorithms' },
  { id: 'd', q: 'Base case?', a: 'Stops a recursion' },
]

describe('STD-011 deck review', () => {
  it('restores position and per-card marks using an owner and deck scoped key', () => {
    const progress = readDeckProgress(JSON.stringify({ cardId: 'c', marks: { a: 'got-it', c: 'missed', removed: 'missed' } }), cards)
    expect(progress).toEqual({ cardId: 'c', marks: { a: 'got-it', c: 'missed' } })
    expect(reviewCards(cards, progress, null, false, null).index).toBe(2)
    expect(deckProgressKey('one', 'deck')).not.toBe(deckProgressKey('two', 'deck'))
    expect(deckProgressKey('one', 'deck')).not.toBe(deckProgressKey('one', 'other'))
    expect(readDeckProgress('{', cards)).toEqual({ cardId: null, marks: {} })
    expect(readDeckProgress('{"cardId":"removed"}', cards).cardId).toBeNull()
  })

  it('filters by topic and missed mark without replacing the saved position', () => {
    const progress = readDeckProgress('{"cardId":"c","marks":{"a":"missed","c":"got-it","b":"missed"}}', cards)
    expect(reviewCards(cards, progress, 'Structures', true, null)).toEqual({ visible: cards.slice(0, 2), index: 0 })
    expect(reviewCards(cards, progress, 'Algorithms', true, null).visible).toEqual([])
    expect(reviewCards(cards, progress, '', false, null).visible).toEqual([cards[3]])
    expect(reviewCards(cards, progress, null, false, null).index).toBe(2)
  })

  it('keeps note order by default and retains the current card across an opt-in shuffle', () => {
    const progress = readDeckProgress('{"cardId":"a"}', cards)
    const order = shuffledCardIds(cards, () => 0)
    expect(order).toEqual(['b', 'c', 'd', 'a'])
    expect(reviewCards(cards, progress, null, false, order)).toEqual({ visible: [cards[1], cards[2], cards[3], cards[0]], index: 3 })
    expect(reviewCards(cards, progress, null, false, null)).toEqual({ visible: cards, index: 0 })
  })
})
