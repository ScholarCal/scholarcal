import type { LessonPreview } from './types'

export type Format = 'all' | LessonPreview['kind']

export function filterLessons(cards: LessonPreview[], format: Format, query: string) {
  const words = query.toLowerCase().trim().split(/\s+/)
  return cards.filter(card => {
    if (format !== 'all' && card.kind !== format) return false
    const text = [card.title, card.description, card.kind, card.keywords].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
}
