/**
 * STD-007: the desktop companion's robot pops up a short note from the
 * owner's notes in its speech bubble now and then ("💡 Kinetic energy:
 * KE = ½ m v²"), so the owner is reminded without opening anything. The
 * bubble states a fact; flashcards (question, then answer) stay in the
 * companion's right-click menu.
 *
 * Pure, so the companion and its tests agree on what is shown and when.
 */
import type { StudyCardDto } from './studySession'

/** How often a note pops up while the robot is idle. */
export const STUDY_BUBBLE_INTERVAL_MS = 45 * 60_000
/** The first note waits a little after the companion starts. */
export const STUDY_BUBBLE_FIRST_DELAY_MS = 10 * 60_000
/** Local hours when notes may pop up: 9:00 to 21:00. */
export const STUDY_BUBBLE_HOURS = { start: 9, end: 21 } as const
/** The robot's bubble shows about three short lines (companion/robot.css). */
const MAX_TEXT = 110
const RECENT = 50

function clip(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

/**
 * One line for the bubble, said as a fact rather than asked: "Kinetic energy:
 * KE = ½ m v²", "Entropy: a measure of disorder". A card whose prompt is a
 * question gives just its answer, with the note it came from.
 */
export function studyBubbleText(card: Pick<StudyCardDto, 'kind' | 'front' | 'back' | 'noteTitle'>): string {
  const front = card.front.replace(/\s+/g, ' ').trim().replace(/\s*=\s*\?$/, '').replace(/^Formula:\s*/i, '')
  const full = card.back.replace(/\s+/g, ' ').trim()
  // One sentence fits the bubble; the rest stays on the flashcard.
  const back = card.kind === 'formula' ? full : full.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? full
  const source = (card.noteTitle ?? '').replace(/\s+/g, ' ').trim()
  const asked = /\?$/.test(front)
  // A bare formula card asks "Newton's second law: F = ?" and answers "F = ma".
  const symbol = front.match(/(?:^|:\s*)([^\s:]{1,12})$/)?.[1]
  const line = asked ? back
    : card.kind === 'formula' && symbol && back.startsWith(`${symbol} =`) ? `${front.slice(0, front.length - symbol.length)}${back}`
    : `${front.replace(/:$/, '')}: ${back}`
  const withSource = asked && source ? `${line} (${source})` : line
  return `💡 ${clip([...withSource].length <= MAX_TEXT ? withSource : line, MAX_TEXT)}`
}

/** Cards that read as a fact on their own come first; a question's answer can lack its context. */
function statementFirst(cards: StudyCardDto[]): StudyCardDto[] {
  const statements = cards.filter((card) => !/\?\s*$/.test(card.front))
  return statements.length > 0 ? statements : cards
}

/** Whether a note should pop up now. */
export function studyBubbleDue({ now, lastShownAt, startedAt, interval = STUDY_BUBBLE_INTERVAL_MS }: {
  now: number
  lastShownAt: number | null
  startedAt: number
  interval?: number
}): boolean {
  const hour = new Date(now).getHours()
  if (hour < STUDY_BUBBLE_HOURS.start || hour >= STUDY_BUBBLE_HOURS.end) return false
  if (now - startedAt < STUDY_BUBBLE_FIRST_DELAY_MS) return false
  return lastShownAt === null || !Number.isFinite(lastShownAt) || now - lastShownAt >= interval
}

/**
 * The card to show: due cards first, then new ones, then any, skipping the
 * ones shown recently; the seed rotates the choice within a group.
 */
export function pickStudyBubble(cards: StudyCardDto[], recent: readonly string[], seed: number): StudyCardDto | null {
  const shown = new Set(recent)
  const fresh = cards.filter((card) => !shown.has(card.key))
  const pool = statementFirst(fresh.length > 0 ? fresh : cards)
  for (const status of ['due', 'new', null] as const) {
    const group = status ? pool.filter((card) => card.status === status) : pool
    if (group.length > 0) return group[Math.abs(Math.floor(seed)) % group.length]
  }
  return null
}

/** The recent list after showing a card, newest last, at most 50 keys. */
export function rememberStudyBubble(recent: readonly string[], key: string): string[] {
  return [...recent.filter((item) => item !== key), key].slice(-RECENT)
}
