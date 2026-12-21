/**
 * The request the owner is still in the middle of.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-017. When the assistant asks "which
 * time works?" and the owner answers "8:30 PM", that answer is part of the
 * request before it. Read alone it says nothing about what to schedule, so the
 * model is handed the request it belongs to. Pure.
 */

export type ConversationTurn = { role: string; content: string }

// How many of the owner's most recent turns can still belong to the request
// being scheduled: the request itself plus a couple of clarification answers.
const OPEN_REQUEST_LOOKBACK_USER_TURNS = 3
/** An answer to a question is short; a longer message is a request of its own. */
const SHORT_ANSWER_MAX_WORDS = 8

/**
 * The owner's turns that the current message is still answering: walking back
 * from the newest turn, a user turn belongs to the open request only while
 * every assistant reply after it was a question. A completed exchange ("Moved
 * your dentist appointment.") closes the earlier request.
 */
export function openRequestUserTurns<Turn extends ConversationTurn>(history: readonly Turn[]): Turn[] {
  const turns: Turn[] = []
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index]
    if (item.role === 'assistant') {
      if (!item.content.includes('?')) break
      continue
    }
    if (item.role !== 'user') continue
    turns.unshift(item)
    if (turns.length >= OPEN_REQUEST_LOOKBACK_USER_TURNS) break
  }
  return turns
}

/** True when the assistant's last words were a question and this message is short enough to be its answer. */
export function answersOpenQuestion(message: string, history: readonly ConversationTurn[]): boolean {
  const last = history[history.length - 1]
  if (!last || last.role !== 'assistant' || !last.content.includes('?')) return false
  const words = message.trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= SHORT_ANSWER_MAX_WORDS
}

/**
 * The owner's message as the model should read it. A short answer to the
 * assistant's question carries the request it belongs to; anything else is
 * returned unchanged.
 */
export function withOpenRequestContext(
  modelMessage: string,
  message: string,
  history: readonly ConversationTurn[],
): string {
  if (!answersOpenQuestion(message, history)) return modelMessage
  const request = openRequestUserTurns(history).map((turn) => turn.content.trim()).filter(Boolean)
  if (request.length === 0) return modelMessage
  const quoted = request.map((turn) => `"${turn}"`).join(' then ')
  return `${modelMessage}\n\n`
    + `[Context from ScholarCal, not written by the user: you just asked the user a question. If the message above answers it, it continues their request: ${quoted}. `
    + 'Keep what they are scheduling, the day and the length from that request, apply this answer to it, and carry the request out now with a scheduling action. '
    + 'Do not ask again what they are planning. A clock time the user states is their choice: schedule it at that time, even if you offered other times or it is outside YOUR FREE WINDOWS.]'
}
