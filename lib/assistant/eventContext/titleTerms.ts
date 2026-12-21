/**
 * The words in the owner's message worth looking for in event titles.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-013. "do u see my cop3410c exam" must
 * find the COP3410C exam wherever it sits on the calendar. Pure.
 */

import type { TitleTerm } from './types'

/** Words that say nothing about which event is meant. */
const STOP_WORDS = new Set([
  // everyday words
  'the', 'and', 'for', 'you', 'your', 'our', 'are', 'was', 'were', 'has', 'have', 'had', 'having', 'not', 'but',
  'with', 'that', 'this', 'these', 'those', 'there', 'their', 'them', 'they', 'what', 'when', 'where', 'which',
  'who', 'whom', 'why', 'how', 'can', 'could', 'would', 'should', 'will', 'shall', 'does', 'did', 'doing', 'done',
  'see', 'seen', 'look', 'show', 'tell', 'know', 'find', 'get', 'got', 'put', 'let', 'make', 'made', 'take',
  'need', 'needs', 'want', 'wants', 'like', 'also', 'well', 'too', 'very', 'just', 'some', 'any', 'all', 'more',
  'most', 'much', 'many', 'few', 'one', 'two', 'three', 'out', 'off', 'into', 'onto', 'from', 'about', 'after',
  'before', 'during', 'until', 'till', 'then', 'than', 'please', 'thanks', 'thank', 'yes', 'yeah', 'yep', 'nope',
  'okay', 'sure', 'its', 'ive', 'ill', 'dont', 'cant', 'isnt', 'not', 'keep', 'going', 'goes', 'went', 'come',
  'have', 'being', 'been', 'is', 'am', 'be', 'do', 'go', 'my', 'me', 'we', 'us', 'so', 'as', 'at', 'on', 'in',
  'of', 'to', 'or', 'if', 'it', 'an', 'up', 'by', 'no',
  // calendar words that every request uses
  'schedule', 'scheduled', 'scheduling', 'reschedule', 'calendar', 'calendars', 'event', 'events', 'time', 'times',
  'date', 'dates', 'day', 'days', 'week', 'weeks', 'weekend', 'month', 'months', 'year', 'years', 'hour', 'hours',
  'minute', 'minutes', 'today', 'tonight', 'tomorrow', 'yesterday', 'morning', 'afternoon', 'evening', 'night',
  'noon', 'midnight', 'next', 'last', 'later', 'early', 'earlier', 'soon', 'free', 'busy', 'open', 'available',
  'session', 'sessions', 'block', 'blocks', 'class', 'classes', 'add', 'book', 'create', 'plan', 'move', 'cancel',
  'delete', 'remove', 'update', 'change', 'remind', 'reminder', 'reminders', 'preferably', 'prefer', 'around',
  'something', 'anything', 'everything', 'thing', 'things', 'stuff', 'momentum',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november',
  'december', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
])

/** "COP3410C", "cop 3410c", "MAC-2311": letters then digits name one course. */
const COURSE_CODE = /\b([a-z]{2,4})[\s-]?(\d{3,4}[a-z]?)\b/gi
const WORD = /[a-z][a-z0-9]{2,}/gi

const CODE_WEIGHT = 3
const WORD_WEIGHT = 1
const DEFAULT_MAX_TERMS = 8

export interface TitleTermExtractor {
  extract(text: string): TitleTerm[]
}

export class DistinctiveTitleTerms implements TitleTermExtractor {
  constructor(private readonly maxTerms = DEFAULT_MAX_TERMS) {}

  extract(text: string): TitleTerm[] {
    const terms = new Map<string, TitleTerm>()
    const lower = text.toLowerCase()

    for (const match of lower.matchAll(COURSE_CODE)) {
      // The title may be written "COP3410C" or "COP 3410C"; one pattern finds both.
      const pattern = `%${match[1]}%${match[2]}%`
      terms.set(pattern, { pattern, weight: CODE_WEIGHT })
    }
    const withoutCodes = lower.replace(COURSE_CODE, ' ')
    for (const match of withoutCodes.matchAll(WORD)) {
      const word = match[0]
      if (STOP_WORDS.has(word) || /^\d+$/.test(word)) continue
      const pattern = `%${word}%`
      if (!terms.has(pattern)) terms.set(pattern, { pattern, weight: WORD_WEIGHT })
    }

    // Course codes first, then words in the order the owner wrote them.
    return [...terms.values()]
      .sort((left, right) => right.weight - left.weight)
      .slice(0, this.maxTerms)
  }
}

/** True when the title matches the `ILIKE` pattern (`%` is any run of characters). */
export function titleMatches(title: string, pattern: string): boolean {
  const source = pattern
    .split('%')
    .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${source}$`, 'i').test(title)
}
