// A semester checklist can be much longer than a conversational message.
// Keep complete documents; silently cutting them loses the later deadlines.
export const MAX_ASSISTANT_MESSAGE_CHARS = 64_000
export const MAX_ASSISTANT_HISTORY_CHARS = 96_000
export const MAX_ASSISTANT_HISTORY_ITEMS = 24

export type AssistantHistoryItem = { role: 'user' | 'assistant'; content: string }

export function boundAssistantHistory(items: AssistantHistoryItem[]): AssistantHistoryItem[] {
  let remaining = MAX_ASSISTANT_HISTORY_CHARS
  const result: AssistantHistoryItem[] = []
  for (const item of items.slice(-MAX_ASSISTANT_HISTORY_ITEMS).reverse()) {
    if (item.content.length > MAX_ASSISTANT_MESSAGE_CHARS || item.content.length > remaining) {
      // Never turn a partial document into what looks like the complete source.
      // Older context can be omitted once the most recent complete turns fill
      // the budget; the current request is separately validated, never cut.
      break
    }
    result.unshift(item)
    remaining -= item.content.length
  }
  return result
}

/** In-memory file facts are scoped to one conversation, never localStorage. */
export class AssistantAttachmentContext {
  private sessionId: string | null = null
  private context: string | undefined

  set(sessionId: string, context: string) {
    this.sessionId = sessionId
    this.context = context
  }

  get(sessionId: string): string | undefined {
    return this.sessionId === sessionId ? this.context : undefined
  }

  clear() {
    this.sessionId = null
    this.context = undefined
  }
}
