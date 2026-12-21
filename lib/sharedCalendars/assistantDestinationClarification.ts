import type { AccessibleSharedCalendar } from './access'
import {
  normalizedCalendarText,
  resolveAssistantCalendarDestination,
  sharedDestination,
  type AssistantCalendarResolution,
} from './assistantDestination'

/**
 * Resolves the answer to a destination question the assistant just asked.
 *
 * `resolveAssistantCalendarDestination` deliberately reads only the current
 * message, and requires a calendar cue ("the friends calendar", "on friends"),
 * so that neither model output nor UI visibility can reroute a write away from
 * Personal. That is the right default and is left untouched.
 *
 * It leaves a gap the assistant itself opens. When it replies
 *
 *   "Which shared calendar should I use: “Team”, “Hanna & Ethan”, “friends”?"
 *
 * the natural answer is the bare word "friends", which carries no cue and
 * matches nothing, so the write silently lands on Personal while the assistant
 * reports success. That is exactly how "Hanging out with Lici and Daniel" ended
 * up on the personal calendar.
 *
 * This closes the gap without weakening the guarantee. A destination is only
 * accepted when the assistant asked the question *and* the user named one of
 * the calendars it actually offered, so the signal is still the user's, never
 * the model's and never mere visibility. Returning null means "not an answer",
 * leaving the existing resolver in charge (chain of responsibility).
 */

export type ClarificationTurn = { role: 'user' | 'assistant'; content: string }

/** The question this module answers. Must match what the resolver emits. */
const DESTINATION_QUESTION = 'which shared calendar should i use'

/**
 * A reply long enough to be a fresh request is not a one-word answer. Chosen
 * generously: "use the friends one please" is still an answer, while
 * "actually schedule dinner with mom tomorrow at 7" is a new instruction.
 */
const MAX_ANSWER_WORDS = 6

/** Filler that may surround a bare calendar name without changing it. */
const ANSWER_FILLER = new Set([
  'the', 'a', 'my', 'our', 'use', 'used', 'using', 'put', 'it', 'in', 'on', 'to',
  'into', 'that', 'this', 'one', 'please', 'lets', 'let', 'calendar', 'shared',
])

function lastAssistantMessage(history: readonly ClarificationTurn[]): string | null {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === 'assistant') return history[i].content ?? ''
  }
  return null
}

/**
 * Calendars whose names appear in the question that was asked.
 *
 * Derived from the offered text rather than from the full accessible list, so a
 * calendar the assistant did not offer cannot be selected by a stray word.
 */
function offeredCalendars(
  question: string,
  calendars: readonly AccessibleSharedCalendar[],
): AccessibleSharedCalendar[] {
  const asked = normalizedCalendarText(question)
  return calendars.filter((calendar) => {
    const name = normalizedCalendarText(calendar.name)
    return name.length > 0 && asked.includes(name)
  })
}

/** Strips filler so "use the friends one please" reduces to "friends". */
function answerCore(message: string): string {
  return normalizedCalendarText(message)
    .split(' ')
    .filter((word) => word.length > 0 && !ANSWER_FILLER.has(word))
    .join(' ')
}

export function resolveDestinationFromClarification(
  message: string,
  calendars: readonly AccessibleSharedCalendar[],
  history: readonly ClarificationTurn[],
): AssistantCalendarResolution | null {
  const question = lastAssistantMessage(history)
  if (!question) return null
  if (!normalizedCalendarText(question).includes(DESTINATION_QUESTION)) return null

  const offered = offeredCalendars(question, calendars)
  if (offered.length === 0) return null

  const words = normalizedCalendarText(message).split(' ').filter(Boolean)
  if (words.length === 0 || words.length > MAX_ANSWER_WORDS) return null

  const core = answerCore(message)
  if (!core) return null

  // Longest name first, so "Hanna & Ethan" is preferred over a calendar merely
  // called "Hanna" when both were offered.
  const matches = [...offered]
    .sort((a, b) => normalizedCalendarText(b.name).length - normalizedCalendarText(a.name).length)
    .filter((calendar) => {
      const name = normalizedCalendarText(calendar.name)
      return core === name || core.includes(name)
    })

  if (matches.length === 0) return null

  const best = matches[0]
  const bestName = normalizedCalendarText(best.name)
  const tied = matches.filter((calendar) => normalizedCalendarText(calendar.name) === bestName)
  if (tied.length > 1) {
    return {
      kind: 'clarification',
      code: 'SHARED_CALENDAR_AMBIGUOUS',
      message: `More than one shared calendar is named “${best.name}”. Which one did you mean? Nothing was scheduled yet.`,
    }
  }

  // Role is re-checked here rather than trusted from the question: entitlement
  // can change between the two turns, and a read-only calendar must never
  // become a write target just because it was offered.
  if (best.role === 'viewer') {
    return {
      kind: 'clarification',
      code: 'SHARED_CALENDAR_READ_ONLY',
      message: `You can view “${best.name}”, but you cannot add events to it. Nothing was scheduled.`,
    }
  }

  return { kind: 'shared', destination: sharedDestination(best) }
}

/**
 * Retains a calendar the user explicitly named while answering short follow-up
 * questions about the same event. A fresh scheduling request starts a new scope.
 */
export class AssistantCalendarConversationPolicy {
  resolve(
    message: string,
    calendars: AccessibleSharedCalendar[],
    history: readonly ClarificationTurn[],
  ): AssistantCalendarResolution {
    const answer = resolveDestinationFromClarification(message, calendars, history)
    if (answer) return answer
    const current = resolveAssistantCalendarDestination(message, calendars)
    if (current.kind !== 'personal') return current
    if (/\b(?:schedule|create|add|book|plan|set up)\b/i.test(message)) return current
    const lastQuestion = lastAssistantMessage(history) ?? ''
    if (message.trim().split(/\s+/).length > 12
      || !lastQuestion.includes('?')
      || !/\b(?:how long|what time|when|am or pm|remind|duration|end|start)\b/i.test(lastQuestion)) return current

    const previous = [...history.slice(-8)].reverse().find((turn) => turn.role === 'user' && /\bcalendar\b/i.test(turn.content))
    if (!previous) return current
    const priorDestination = resolveAssistantCalendarDestination(previous.content, calendars)
    return priorDestination.kind === 'shared' ? priorDestination : current
  }
}
