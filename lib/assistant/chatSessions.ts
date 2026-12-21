/**
 * Server-owned Ask ScholarCal conversations (AST-031..033).
 *
 * A client that sends `conversation_id` (a UUID, or `null` to start a new
 * chat) sends only its new message: the server loads the recent turns of that
 * conversation from `assistant_messages`, saves the user message and the reply,
 * and records what the reply is waiting on (`pending_state`) on the
 * conversation row. Requests without `conversation_id` (older app builds, the
 * public API, the desktop companion) keep the client-history protocol and are
 * not saved here.
 *
 * The conversation id is the same value as `assistant_messages.session_id`.
 */

import { NextResponse } from 'next/server'
import { authenticateRequest, type AuthenticatedRequest } from '@/lib/auth/requestAuth'
import { boundAssistantHistory, type AssistantHistoryItem } from '@/lib/assistant/requestContext'

/** Rows read per turn; boundAssistantHistory then applies the item and char budget. */
export const SERVER_HISTORY_SCAN_ROWS = 48

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TITLE_MAX_CHARS = 80

/** Reply stages that leave a card waiting on the owner. */
const PENDING_STAGES = new Set([
  'proposed',
  'availability_unverified',
  'conflict',
  'batch_proposal',
  'proposed_multi',
  'email_send_confirm',
])

type Supabase = AuthenticatedRequest['supabase']

export type ConversationRequest =
  | { kind: 'legacy' }
  | {
      kind: 'server'
      conversationId: string
      isNew: boolean
      /** The web app saves every message it shows itself; the server then only reads. */
      clientSavesTurn: boolean
      message: string
      commandId: string | null
      /** The body to hand the schedule handler: session_id set, client history dropped. */
      body: Record<string, unknown>
    }

export function isConversationId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

/**
 * Decides which protocol a schedule request uses. Only an explicit
 * `conversation_id` key opts in, so API-key agents and old builds that send
 * `{ message, history, session_id }` behave exactly as before.
 */
export function readConversationRequest(
  decoded: unknown,
  mintId: () => string = () => crypto.randomUUID(),
): ConversationRequest {
  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) return { kind: 'legacy' }
  const raw = decoded as Record<string, unknown>
  if (!Object.prototype.hasOwnProperty.call(raw, 'conversation_id')) return { kind: 'legacy' }

  const requested = raw.conversation_id
  const isNew = !isConversationId(requested)
  const conversationId = isNew ? mintId() : (requested as string).toLowerCase()
  const body: Record<string, unknown> = { ...raw }
  delete body.conversation_id
  delete body.client_saves_turn
  // The server's copy of the conversation replaces anything the client sent.
  delete body.history
  body.session_id = conversationId

  return {
    kind: 'server',
    conversationId,
    isNew,
    clientSavesTurn: raw.client_saves_turn === true,
    message: typeof raw.message === 'string' ? raw.message.trim() : '',
    commandId: isConversationId(raw.command_id) ? raw.command_id : null,
    body,
  }
}

/**
 * Stored rows (oldest first) → the bounded history the model sees. A trailing
 * user row identical to the current message is dropped: the web app saves the
 * message it is about to send, and that save can land before this read.
 */
export function historyFromStoredMessages(
  rows: ReadonlyArray<{ role?: unknown; content?: unknown }>,
  currentMessage: string,
): AssistantHistoryItem[] {
  const turns: AssistantHistoryItem[] = []
  for (const row of rows) {
    if (row.role !== 'user' && row.role !== 'assistant') continue
    if (typeof row.content !== 'string' || row.content.trim().length === 0) continue
    turns.push({ role: row.role, content: row.content })
  }
  const last = turns[turns.length - 1]
  if (last && last.role === 'user' && last.content.trim() === currentMessage.trim()) turns.pop()
  return boundAssistantHistory(turns)
}

export async function loadConversationHistory(
  supabase: Supabase,
  userId: string,
  conversationId: string,
  currentMessage: string,
): Promise<AssistantHistoryItem[]> {
  const { data, error } = await (supabase as any)
    .from('assistant_messages')
    .select('role, content, created_at')
    .eq('user_id', userId)
    .eq('session_id', conversationId)
    .in('role', ['user', 'assistant'])
    .order('created_at', { ascending: false })
    .limit(SERVER_HISTORY_SCAN_ROWS)
  if (error || !Array.isArray(data)) return []
  return historyFromStoredMessages([...data].reverse(), currentMessage)
}

/** The text a client shows for a schedule response, or null when there is none. */
export function replyText(data: Record<string, unknown>): string | null {
  for (const key of ['assistant_message', 'message', 'error'] as const) {
    const value = data[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

/** What a client needs to rebuild the reply's card when the chat is reopened. */
export function replyMetadata(data: Record<string, unknown>, commandId: string | null): Record<string, unknown> {
  const metadata: Record<string, unknown> = { source: 'server_conversation' }
  if (typeof data.stage === 'string') metadata.stage = data.stage
  if (data.intent && typeof data.intent === 'object') metadata.intent = data.intent
  if (typeof data.workflow_id === 'string') metadata.workflow_id = data.workflow_id
  if (Array.isArray(data.time_options)) metadata.time_options = data.time_options
  if (Array.isArray(data.sources) && data.sources.length > 0) metadata.sources = data.sources
  if (commandId && metadata.intent) metadata.command_id = commandId
  return metadata
}

/** The conversation's pending state after this reply (null clears it). */
export function pendingStateFor(
  data: Record<string, unknown>,
  messageId: string | null,
  commandId: string | null,
): Record<string, unknown> | null {
  if (typeof data.stage !== 'string' || !PENDING_STAGES.has(data.stage) || !messageId) return null
  return {
    message_id: messageId,
    stage: data.stage,
    ...(typeof data.workflow_id === 'string' ? { workflow_id: data.workflow_id } : {}),
    ...(commandId && data.intent ? { command_id: commandId } : {}),
  }
}

/** Should this response become part of the stored conversation? */
export function shouldSaveTurn(status: number, data: Record<string, unknown>): boolean {
  if (status === 401 || status === 429) return false
  if (status >= 200 && status < 300) return true
  // A conflict or clarification card is a real reply even on a non-2xx status.
  return typeof data.stage === 'string'
}

export function conversationTitle(message: string): string | null {
  const flat = message.replace(/\s+/g, ' ').trim()
  return flat ? flat.slice(0, TITLE_MAX_CHARS) : null
}

export async function saveConversationTurn(
  supabase: Supabase,
  input: {
    userId: string
    conversationId: string
    message: string
    reply: string
    metadata: Record<string, unknown>
    startedAt: Date
  },
): Promise<string | null> {
  const db = supabase as any
  const repliedAt = new Date(Math.max(Date.now(), input.startedAt.getTime() + 1))
  const { error: userError } = await db.from('assistant_messages').insert({
    user_id: input.userId,
    session_id: input.conversationId,
    role: 'user',
    content: input.message,
    created_at: input.startedAt.toISOString(),
  })
  if (userError) return null
  const { data, error } = await db.from('assistant_messages').insert({
    user_id: input.userId,
    session_id: input.conversationId,
    role: 'assistant',
    content: input.reply,
    metadata: input.metadata,
    created_at: repliedAt.toISOString(),
  }).select('id').single()
  if (error || !data) return null
  return typeof data.id === 'string' ? data.id : null
}

/**
 * Records the pending card on the conversation row. The insert trigger creates
 * and bumps the row; the upsert here also covers a database where it has not
 * run yet. Best-effort: a missing table must never fail the chat.
 */
export async function setConversationPendingState(
  supabase: Supabase,
  userId: string,
  conversationId: string,
  pendingState: Record<string, unknown> | null,
  title: string | null,
): Promise<void> {
  try {
    const db = supabase as any
    const { data: existing } = await db.from('assistant_chat_sessions')
      .select('id')
      .eq('user_id', userId)
      .eq('id', conversationId)
      .maybeSingle()
    if (existing) {
      await db.from('assistant_chat_sessions')
        .update({ pending_state: pendingState, updated_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('id', conversationId)
    } else {
      await db.from('assistant_chat_sessions').insert({
        id: conversationId,
        user_id: userId,
        title,
        pending_state: pendingState,
      })
    }
  } catch {
    // best-effort
  }
}

/** Deletes one conversation (or all of a user's), messages included. */
export async function deleteConversations(
  supabase: Supabase,
  userId: string,
  conversationId: string | null,
): Promise<{ error: string | null }> {
  const db = supabase as any
  const scoped = (query: any) => (conversationId ? query.eq('session_id', conversationId) : query)
  const { error } = await scoped(db.from('assistant_messages').delete().eq('user_id', userId))
  if (error) return { error: error.message ?? 'Delete failed' }
  // Pending clarifications belong to the chat they were asked in.
  await scoped(db.from('assistant_clarification_contracts').delete().eq('user_id', userId))
  const sessions = db.from('assistant_chat_sessions').delete().eq('user_id', userId)
  const { error: sessionError } = await (conversationId ? sessions.eq('id', conversationId) : sessions)
  // The sessions table is new; before its migration runs only messages exist.
  if (sessionError && !isMissingRelation(sessionError)) return { error: sessionError.message ?? 'Delete failed' }
  return { error: null }
}

export function isMissingRelation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === '42P01' || error.code === 'PGRST205' || /does not exist|could not find the table/i.test(error.message ?? '')
}

/**
 * Wraps the schedule handler: server-protocol requests get their history from
 * the database and their turn saved; everything else passes straight through.
 */
export async function withServerConversation(
  req: Request,
  handler: (req: Request) => Promise<Response>,
): Promise<Response> {
  const rawBody = await req.text()
  let decoded: unknown
  try {
    decoded = JSON.parse(rawBody || '{}')
  } catch {
    decoded = undefined
  }
  const conversation = readConversationRequest(decoded)
  const forward = (body: string) => {
    const headers = new Headers(req.headers)
    headers.delete('content-length')
    return handler(new Request(req.url, { method: req.method, headers, body }))
  }
  if (conversation.kind === 'legacy') return forward(rawBody)

  const auth = await authenticateRequest(req, { apiKeyScope: 'agent:write' })
  if (!auth) return NextResponse.json({ error: 'Authentication required' }, { status: 401 })
  const { supabase, user } = auth

  const startedAt = new Date()
  const history = conversation.isNew
    ? []
    : await loadConversationHistory(supabase, user.id, conversation.conversationId, conversation.message)
  const response = await forward(JSON.stringify({ ...conversation.body, history }))

  let data: Record<string, unknown>
  try {
    data = await response.clone().json()
  } catch {
    return response
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return response

  let messageId: string | null = null
  const reply = replyText(data)
  if (!conversation.clientSavesTurn && reply && conversation.message && shouldSaveTurn(response.status, data)) {
    messageId = await saveConversationTurn(supabase, {
      userId: user.id,
      conversationId: conversation.conversationId,
      message: conversation.message,
      reply,
      metadata: replyMetadata(data, conversation.commandId),
      startedAt,
    })
    if (messageId) {
      await setConversationPendingState(
        supabase,
        user.id,
        conversation.conversationId,
        pendingStateFor(data, messageId, conversation.commandId),
        conversationTitle(conversation.message),
      )
    }
  }

  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(JSON.stringify({
    ...data,
    conversation_id: conversation.conversationId,
    ...(messageId ? { message_id: messageId } : {}),
  }), { status: response.status, headers })
}
