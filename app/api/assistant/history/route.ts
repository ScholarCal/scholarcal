/**
 * GET  /api/assistant/history
 *   Returns chat history for the authenticated user.
 *   Query params:
 *     - limit (default 50, max 200)
 *     - session_id (optional, filters message list to one thread)
 *     - view=threads (optional, returns grouped chat threads instead of raw messages)
 *
 * POST /api/assistant/history
 *   Body: { role: "user"|"assistant", content: string, metadata?: object, session_id?: string }
 *   Saves a single message for the authenticated user.
 *   Returns 201 with { id }.
 *
 * PATCH /api/assistant/history
 *   Body: { session_id: uuid, pending_state: null }
 *   Clears the card a chat is waiting on once the owner confirmed or dismissed it.
 *
 * DELETE /api/assistant/history?session_id=<uuid>   deletes one chat
 * DELETE /api/assistant/history?all=true            deletes every chat
 *   Messages are removed for real, with the chat's pending clarifications (AST-032).
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest, type AuthenticatedRequest } from '@/lib/auth/requestAuth'
import { listPendingClarificationContracts } from '@/lib/assistant/clarificationContracts'
import { deleteConversations, isConversationId, isMissingRelation } from '@/lib/assistant/chatSessions'

const messageSchema = z.object({
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string().transform(s => s.trim()).pipe(z.string().min(1, 'content is required')),
  metadata: z.record(z.unknown()).nullable().optional(),
  session_id: z.string().max(120).optional(),
})

export const dynamic = 'force-dynamic'

const MAX_LIMIT = 200
const DEFAULT_LIMIT = 50
const MAX_THREAD_SCAN = 2000

// ── GET ───────────────────────────────────────────────────────────────────────

export async function GET(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  const { searchParams } = new URL(request.url)
  const rawLimit = parseInt(searchParams.get('limit') ?? String(DEFAULT_LIMIT), 10)
  const limit = isNaN(rawLimit) ? DEFAULT_LIMIT : Math.min(rawLimit, MAX_LIMIT)
  const sessionId = searchParams.get('session_id')?.trim() || null
  const view = (searchParams.get('view') ?? 'messages').toLowerCase()

  if (view === 'threads') {
    const sessionThreads = await listSessionThreads(supabase, user.id, limit)
    if (sessionThreads) return NextResponse.json({ threads: sessionThreads })

    const scanLimit = Math.min(MAX_THREAD_SCAN, Math.max(limit * 100, limit))
    const { data, error } = await supabase
      .from('assistant_messages')
      .select('id, role, content, created_at, session_id')
      .eq('user_id', user.id as never)
      .order('created_at', { ascending: false })
      .limit(scanLimit)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    const grouped = new Map<string, { session_id: string; created_at: string; last_message: string; last_role: string; message_count: number }>()
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const sid = typeof row.session_id === 'string' && row.session_id.trim() ? row.session_id : 'legacy'
      const existing = grouped.get(sid)
      if (!existing) {
        grouped.set(sid, {
          session_id: sid,
          created_at: String(row.created_at ?? ''),
          last_message: String(row.content ?? ''),
          last_role: String(row.role ?? 'assistant'),
          message_count: 1,
        })
      } else {
        existing.message_count += 1
      }
    }

    return NextResponse.json({ threads: Array.from(grouped.values()).slice(0, limit) })
  }

  let query = supabase
    .from('assistant_messages')
    .select('id, role, content, metadata, created_at, session_id')
    .eq('user_id', user.id as never)
    .order('created_at', { ascending: true })

  if (sessionId) {
    query = query.eq('session_id', sessionId as never)
  }

  const { data, error } = await query.limit(limit)

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const pendingContracts = sessionId
    ? await listPendingClarificationContracts(supabase, user.id, sessionId).catch(() => [])
    : []
  const pendingState = sessionId && isConversationId(sessionId)
    ? await readPendingState(supabase, user.id, sessionId)
    : null

  return NextResponse.json({
    messages: data ?? [],
    pending_clarification_contracts: pendingContracts,
    pending_state: pendingState,
  })
}

type ThreadSummary = {
  session_id: string
  title: string | null
  created_at: string
  updated_at: string
  last_message: string
  last_role: string
  message_count: number
}

/**
 * Chats newest-activity first from assistant_chat_sessions, with each chat's
 * last message and count. Null when the table is not there yet, so the caller
 * falls back to grouping raw messages.
 */
async function listSessionThreads(
  supabase: AuthenticatedRequest['supabase'],
  userId: string,
  limit: number,
): Promise<ThreadSummary[] | null> {
  const db = supabase as any
  const { data: sessions, error } = await db
    .from('assistant_chat_sessions')
    .select('id, title, created_at, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(limit)
  if (error) return null
  const rows = (sessions ?? []) as Array<{ id: string; title: string | null; created_at: string; updated_at: string }>
  if (rows.length === 0) return []

  const { data: messages } = await db
    .from('assistant_messages')
    .select('session_id, role, content, created_at')
    .eq('user_id', userId)
    .in('session_id', rows.map((row) => row.id))
    .order('created_at', { ascending: false })
    .limit(MAX_THREAD_SCAN)
  const latest = new Map<string, { role: string; content: string; count: number }>()
  for (const message of (messages ?? []) as Array<{ session_id: string; role: string; content: string }>) {
    const current = latest.get(message.session_id)
    if (current) current.count += 1
    else latest.set(message.session_id, { role: message.role, content: message.content, count: 1 })
  }

  return rows.flatMap((row) => {
    const last = latest.get(row.id)
    // A chat whose messages are all gone is not shown.
    if (!last) return []
    return [{
      session_id: row.id,
      title: row.title,
      created_at: row.created_at,
      updated_at: row.updated_at,
      last_message: last.content,
      last_role: last.role,
      message_count: last.count,
    }]
  })
}

async function readPendingState(supabase: unknown, userId: string, sessionId: string): Promise<unknown> {
  try {
    const { data } = await (supabase as any)
      .from('assistant_chat_sessions')
      .select('pending_state')
      .eq('user_id', userId)
      .eq('id', sessionId)
      .maybeSingle()
    return data?.pending_state ?? null
  } catch {
    return null
  }
}

// ── PATCH ─────────────────────────────────────────────────────────────────────

const patchSchema = z.object({
  session_id: z.string().uuid(),
  pending_state: z.null(),
}).strict()

export async function PATCH(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }
  const { error } = await (auth.supabase as any)
    .from('assistant_chat_sessions')
    .update({ pending_state: null })
    .eq('user_id', auth.user.id)
    .eq('id', parsed.data.session_id)
  if (error && !isMissingRelation(error)) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}

// ── DELETE ────────────────────────────────────────────────────────────────────

export async function DELETE(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { searchParams } = new URL(request.url)
  const sessionId = searchParams.get('session_id')?.trim() || null
  const all = searchParams.get('all') === 'true'
  if (!all && !sessionId) {
    return NextResponse.json({ error: 'Pass session_id or all=true' }, { status: 400 })
  }
  if (all && sessionId) {
    return NextResponse.json({ error: 'Pass session_id or all=true, not both' }, { status: 400 })
  }

  const { error } = await deleteConversations(auth.supabase, auth.user.id, all ? null : sessionId)
  if (error) {
    return NextResponse.json({ error }, { status: 500 })
  }
  return NextResponse.json({ deleted: all ? 'all' : sessionId })
}

// ── POST ──────────────────────────────────────────────────────────────────────

export async function POST(request: Request) {
  const auth = await authenticateRequest(request)
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { supabase, user } = auth

  let rawBody: unknown
  try {
    rawBody = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = messageSchema.safeParse(rawBody)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', details: parsed.error.flatten() }, { status: 400 })
  }

  const { role, content, metadata: rawMetadata, session_id: rawSessionId } = parsed.data
  const metadata = rawMetadata ?? null
  const resolvedSessionId = rawSessionId?.trim() || 'legacy'

  const { data, error } = await supabase
    .from('assistant_messages')
    .insert({
      user_id: user.id,
      role: role as 'user' | 'assistant' | 'system',
      content: content.trim(),
      metadata: metadata as never,
      session_id: resolvedSessionId,
    })
    .select('id, session_id')
    .single()

  if (error || !data) {
    return NextResponse.json({ error: error?.message ?? 'Insert failed' }, { status: 500 })
  }

  return NextResponse.json({ id: data.id, session_id: data.session_id }, { status: 201 })
}
