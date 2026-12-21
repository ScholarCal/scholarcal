/**
 * AST-031: a client that sends `conversation_id` sends only its new message;
 * the server reads the earlier turns and saves the turn. Clients without it
 * (old app builds, the public API, the companion) keep the old protocol.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: vi.fn() }))

import { authenticateRequest } from '@/lib/auth/requestAuth'
import {
  historyFromStoredMessages,
  pendingStateFor,
  readConversationRequest,
  replyMetadata,
  shouldSaveTurn,
  withServerConversation,
} from './chatSessions'

const CONVERSATION = '6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b'
const COMMAND = '1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9'

describe('readConversationRequest', () => {
  it('leaves requests without conversation_id on the old protocol', () => {
    expect(readConversationRequest({ message: 'hi', history: [{ role: 'user', content: 'x' }], session_id: CONVERSATION }))
      .toEqual({ kind: 'legacy' })
    expect(readConversationRequest({ message: 'hi', command_id: COMMAND, history: [] })).toEqual({ kind: 'legacy' })
  })

  it('drops client history and maps the conversation onto session_id', () => {
    const request = readConversationRequest({
      message: ' move it ', conversation_id: CONVERSATION, command_id: COMMAND,
      history: [{ role: 'user', content: 'forged' }],
    })
    expect(request).toMatchObject({ kind: 'server', conversationId: CONVERSATION, isNew: false, clientSavesTurn: false, message: 'move it' })
    if (request.kind !== 'server') throw new Error('expected server protocol')
    expect(request.body).toEqual({ message: ' move it ', command_id: COMMAND, session_id: CONVERSATION })
  })

  it('mints an id for a new chat (conversation_id: null)', () => {
    const request = readConversationRequest({ message: 'hi', conversation_id: null, client_saves_turn: true }, () => CONVERSATION)
    expect(request).toMatchObject({ kind: 'server', conversationId: CONVERSATION, isNew: true, clientSavesTurn: true })
    if (request.kind === 'server') expect(request.body).not.toHaveProperty('client_saves_turn')
  })
})

describe('historyFromStoredMessages', () => {
  it('keeps user/assistant turns in order and drops a trailing copy of the current message', () => {
    expect(historyFromStoredMessages([
      { role: 'user', content: 'Plan Friday' },
      { role: 'system', content: 'internal' },
      { role: 'assistant', content: 'What time?' },
      { role: 'assistant', content: '   ' },
      { role: 'user', content: '3pm' },
    ], '3pm')).toEqual([
      { role: 'user', content: 'Plan Friday' },
      { role: 'assistant', content: 'What time?' },
    ])
  })

  it('stays bounded to the history item budget', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `turn ${i}` }))
    const history = historyFromStoredMessages(rows, 'new')
    expect(history).toHaveLength(24)
    expect(history.at(-1)?.content).toBe('turn 39')
  })
})

describe('reply bookkeeping', () => {
  it('records the pending card only for waiting stages', () => {
    expect(pendingStateFor({ stage: 'proposed', intent: { a: 1 } }, 'm1', COMMAND)).toEqual({ message_id: 'm1', stage: 'proposed', command_id: COMMAND })
    expect(pendingStateFor({ stage: 'batch_proposal', workflow_id: 'w1' }, 'm1', null)).toEqual({ message_id: 'm1', stage: 'batch_proposal', workflow_id: 'w1' })
    expect(pendingStateFor({ stage: 'answer' }, 'm1', null)).toBeNull()
    expect(pendingStateFor({ stage: 'confirmed' }, 'm1', null)).toBeNull()
  })

  it('stores what a reopened chat needs to rebuild the card', () => {
    expect(replyMetadata({ stage: 'proposed', intent: { title: 'Gym' }, assistant_message: 'x' }, COMMAND))
      .toEqual({ source: 'server_conversation', stage: 'proposed', intent: { title: 'Gym' }, command_id: COMMAND })
  })

  it('does not save auth failures or usage-limit replies', () => {
    expect(shouldSaveTurn(401, { error: 'Authentication required' })).toBe(false)
    expect(shouldSaveTurn(429, { stage: 'limit' })).toBe(false)
    expect(shouldSaveTurn(400, { error: 'bad' })).toBe(false)
    expect(shouldSaveTurn(409, { stage: 'conflict' })).toBe(true)
    expect(shouldSaveTurn(200, { assistant_message: 'ok' })).toBe(true)
  })
})

type Insert = { table: string; row: Record<string, unknown> }

function fakeSupabase(stored: Array<{ role: string; content: string }>) {
  const inserts: Insert[] = []
  const filters: Array<[string, string, unknown]> = []
  const from = vi.fn((table: string) => {
    const builder: any = {}
    builder.select = vi.fn(() => builder)
    builder.eq = vi.fn((column: string, value: unknown) => { filters.push([table, column, value]); return builder })
    builder.in = vi.fn(() => builder)
    builder.order = vi.fn(() => builder)
    builder.limit = vi.fn(async () => ({ data: [...stored].reverse(), error: null }))
    builder.maybeSingle = vi.fn(async () => ({ data: { id: CONVERSATION }, error: null }))
    builder.update = vi.fn(() => builder)
    builder.then = (resolve: (value: unknown) => void) => resolve({ data: null, error: null })
    builder.insert = vi.fn((row: Record<string, unknown>) => {
      inserts.push({ table, row })
      const result = { data: { id: `${row.role}-row` }, error: null }
      return { select: () => ({ single: async () => result }), then: (resolve: (value: unknown) => void) => resolve(result) }
    })
    return builder
  })
  return { client: { from } as any, inserts, filters }
}

describe('withServerConversation', () => {
  beforeEach(() => vi.mocked(authenticateRequest).mockReset())

  const request = (body: unknown) => new Request('https://scholarcal.test/api/assistant/schedule', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer t' }, body: JSON.stringify(body),
  })

  it('passes old-protocol bodies through untouched and saves nothing', async () => {
    const handler = vi.fn(async (req: Request) => Response.json({ seen: await req.json() }))
    const legacy = { message: 'hi', history: [{ role: 'user', content: 'earlier' }], session_id: CONVERSATION }
    const response = await withServerConversation(request(legacy), handler)
    expect(await response.json()).toEqual({ seen: legacy })
    expect(authenticateRequest).not.toHaveBeenCalled()
  })

  it('answers from the stored conversation and saves the turn', async () => {
    const db = fakeSupabase([{ role: 'user', content: 'Plan Friday' }, { role: 'assistant', content: 'What time?' }])
    vi.mocked(authenticateRequest).mockResolvedValue({ supabase: db.client, user: { id: 'owner-1' }, authMode: 'bearer', scopes: ['*'] } as any)
    let seen: Record<string, unknown> = {}
    const handler = vi.fn(async (req: Request) => {
      seen = await req.json()
      return Response.json({ stage: 'proposed', intent: { title: 'Study' }, assistant_message: 'Friday 3pm?' })
    })

    const response = await withServerConversation(request({ message: '3pm', conversation_id: CONVERSATION, command_id: COMMAND }), handler)
    const data = await response.json()

    expect(seen.history).toEqual([{ role: 'user', content: 'Plan Friday' }, { role: 'assistant', content: 'What time?' }])
    expect(seen.session_id).toBe(CONVERSATION)
    expect(seen).not.toHaveProperty('conversation_id')
    expect(data).toMatchObject({ conversation_id: CONVERSATION, message_id: 'assistant-row', assistant_message: 'Friday 3pm?' })
    const saved = db.inserts.filter((insert) => insert.table === 'assistant_messages').map((insert) => insert.row)
    expect(saved.map((row) => [row.role, row.content, row.user_id, row.session_id])).toEqual([
      ['user', '3pm', 'owner-1', CONVERSATION],
      ['assistant', 'Friday 3pm?', 'owner-1', CONVERSATION],
    ])
    expect(saved[1].metadata).toMatchObject({ stage: 'proposed', command_id: COMMAND })
    // Every read is scoped to the signed-in owner (API keys use the service role).
    expect(db.filters).toContainEqual(['assistant_messages', 'user_id', 'owner-1'])
  })

  it('does not save again when the web app saves its own messages', async () => {
    const db = fakeSupabase([])
    vi.mocked(authenticateRequest).mockResolvedValue({ supabase: db.client, user: { id: 'owner-1' }, authMode: 'cookie', scopes: ['*'] } as any)
    const handler = vi.fn(async () => Response.json({ stage: 'answer', assistant_message: 'Yes.' }))
    const response = await withServerConversation(request({ message: 'hi', conversation_id: CONVERSATION, client_saves_turn: true }), handler)
    expect((await response.json()).conversation_id).toBe(CONVERSATION)
    expect(db.inserts).toEqual([])
  })

  it('rejects an unauthenticated server-protocol request before calling the model', async () => {
    vi.mocked(authenticateRequest).mockResolvedValue(null)
    const handler = vi.fn()
    const response = await withServerConversation(request({ message: 'hi', conversation_id: CONVERSATION }), handler)
    expect(response.status).toBe(401)
    expect(handler).not.toHaveBeenCalled()
  })
})
