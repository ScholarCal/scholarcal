/**
 * The times the assistant offers when a request has no start time (AST-009).
 * The server sends `time_options`; the phone shows each as a button and sends
 * the option's label back as the owner's next message when it is tapped.
 */

export type AssistantTimeOption = { label: string }

const MAX_TIME_OPTIONS = 3

export function readTimeOptions(data: Record<string, unknown>): AssistantTimeOption[] {
  if (data.stage !== 'clarification' || !Array.isArray(data.time_options)) return []
  const options: AssistantTimeOption[] = []
  for (const entry of data.time_options) {
    const label = entry && typeof entry === 'object' ? (entry as { label?: unknown }).label : undefined
    if (typeof label !== 'string' || !label.trim()) continue
    if (options.some((option) => option.label === label.trim())) continue
    options.push({ label: label.trim() })
    if (options.length >= MAX_TIME_OPTIONS) break
  }
  return options
}

/** Buttons belong to the newest message only: an older offer is already answered. */
export function showsTimeOptions(messages: ReadonlyArray<{ id: string }>, messageId: string): boolean {
  return messages.length > 0 && messages[messages.length - 1].id === messageId
}
