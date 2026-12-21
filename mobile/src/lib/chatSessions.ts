import type { AssistantMessage } from '../types'
import { readTimeOptions } from './assistantTimeOptions'

/**
 * Server-owned conversations on the phone (AST-031..033).
 *
 * The phone sends only the new message and the conversation id; the server
 * keeps the turns, so past chats are the same list the web shows.
 */

export type ChatThread = {
  session_id: string
  title?: string | null
  created_at: string
  updated_at?: string
  last_message: string
  last_role: string
  message_count: number
}

export type StoredChatMessage = {
  id?: string
  role: string
  content: string
  metadata?: Record<string, unknown> | null
}

export type PendingState = { message_id?: string; stage?: string; workflow_id?: string; command_id?: string } | null

/** The whole request body: no history, the server loads it. */
export function scheduleRequestBody(input: {
  message: string
  conversationId: string
  commandId: string
  timezone?: string
}) {
  return {
    message: input.message,
    conversation_id: input.conversationId,
    command_id: input.commandId,
    ...(input.timezone ? { client_timezone: input.timezone } : {}),
  }
}

/**
 * Stored rows → screen messages. Only the reply the conversation is still
 * waiting on gets its Confirm card back; older proposals were answered.
 */
export function messagesFromServer(rows: ReadonlyArray<StoredChatMessage>, pending: PendingState): AssistantMessage[] {
  const messages: AssistantMessage[] = []
  for (const row of rows) {
    if (row.role !== 'user' && row.role !== 'assistant') continue
    if (typeof row.content !== 'string' || !row.content.trim()) continue
    const message: AssistantMessage = { id: row.id ?? crypto.randomUUID(), role: row.role, content: row.content }
    const metadata = row.metadata ?? {}
    if (row.role === 'assistant' && pending?.message_id && row.id === pending.message_id) {
      const stage = metadata.stage
      if ((stage === 'proposed' || stage === 'availability_unverified') && metadata.intent && typeof metadata.intent === 'object') {
        message.pendingIntent = metadata.intent as Record<string, unknown>
        if (typeof metadata.command_id === 'string') message.pendingCommandId = metadata.command_id
        message.availabilityOverride = stage === 'availability_unverified'
      }
      if (stage === 'batch_proposal' && typeof metadata.workflow_id === 'string') message.pendingWorkflowId = metadata.workflow_id
    }
    if (row.role === 'assistant') {
      const timeOptions = readTimeOptions(metadata)
      if (timeOptions.length) message.timeOptions = timeOptions
    }
    messages.push(message)
  }
  return messages
}

export function threadTitle(thread: ChatThread): string {
  const title = (thread.title ?? '').trim()
  if (title) return title
  const last = thread.last_message.replace(/\s+/g, ' ').trim()
  return last ? last.slice(0, 80) : 'Untitled chat'
}

export function threadDate(thread: ChatThread, now = new Date()): string {
  const when = new Date(thread.updated_at || thread.created_at)
  if (Number.isNaN(when.getTime())) return ''
  const sameDay = when.toDateString() === now.toDateString()
  return sameDay
    ? when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : when.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function conversationStorageKey(userId: string | null | undefined) {
  return `scholarcal.mobile.assistant-conversation.${userId ?? 'anonymous'}`
}

/**
 * The conversation to open on launch. Builds before server-owned chats kept a
 * session id under the old key; reusing it means the first chat after the
 * update is the one already on screen.
 */
export function initialConversationId(storage: Pick<Storage, 'getItem'>, userId: string | null | undefined): { id: string; fromOldBuild: boolean } {
  const current = storage.getItem(conversationStorageKey(userId))
  if (current && UUID_PATTERN.test(current)) return { id: current, fromOldBuild: false }
  const legacy = storage.getItem(`scholarcal.mobile.assistant-session.${userId ?? 'anonymous'}`)
  if (legacy && UUID_PATTERN.test(legacy)) return { id: legacy, fromOldBuild: true }
  return { id: crypto.randomUUID(), fromOldBuild: false }
}
