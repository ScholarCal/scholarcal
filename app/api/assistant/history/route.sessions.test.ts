/**
 * AST-032: past chats come from assistant_chat_sessions, and deleting a chat
 * (or all of them) removes the messages for real, scoped to the owner.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: vi.fn() }))
vi.mock('@/lib/assistant/clarificationContracts', () => ({ listPendingClarificationContracts: vi.fn(async () => []) }))

import { authenticateRequest } from '@/lib/auth/requestAuth'
import { DELETE, GET, PATCH } from './route'

const CHAT = '6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b'

type Call = { table: string; op: string; filters: Array<[string, unknown]> }

function fakeDb(tables: Record<string, { data?: unknown; error?: { code?: string; message: string } | null }>) {
  const calls: Call[] = []
  const from = vi.fn((table: string) => {
    const call: Call = { table, op: 'select', filters: [] }
    calls.push(call)
    const result = () => ({ data: tables[table]?.data ?? [], error: tables[table]?.error ?? null })
    const builder: any = {
      select: () => builder,
      delete: () => { call.op = 'delete'; return builder },
      update: () => { call.op = 'update'; return builder },
      eq: (column: string, value: unknown) => { call.filters.push([column, value]); return builder },
      in: (column: string, value: unknown) => { call.filters.push([column, value]); return builder },
      order: () => builder,
      limit: async () => result(),
      maybeSingle: async () => result(),
      then: (resolve: (value: unknown) => void) => resolve(result()),
    }
    return builder
  })
  return { client: { from } as any, calls }
}

function signIn(db: ReturnType<typeof fakeDb>) {
  vi.mocked(authenticateRequest).mockResolvedValue({ supabase: db.client, user: { id: 'owner-1' }, authMode: 'bearer', scopes: ['*'] } as any)
}

const url = (query: string) => `https://scholarcal.test/api/assistant/history?${query}`

describe('assistant chat sessions (history route)', () => {
  beforeEach(() => vi.mocked(authenticateRequest).mockReset())

  it('deletes one chat: its messages, clarifications and row, all scoped to the owner', async () => {
    const db = fakeDb({})
    signIn(db)
    const response = await DELETE(new Request(url(`session_id=${CHAT}`), { method: 'DELETE' }))
    expect(response.status).toBe(200)
    const deletes = db.calls.filter((call) => call.op === 'delete')
    expect(deletes.map((call) => call.table)).toEqual(['assistant_messages', 'assistant_clarification_contracts', 'assistant_chat_sessions'])
    for (const call of deletes) expect(call.filters).toContainEqual(['user_id', 'owner-1'])
    expect(deletes[0].filters).toContainEqual(['session_id', CHAT])
    expect(deletes[2].filters).toContainEqual(['id', CHAT])
  })

  it('clear all deletes every chat of the owner only', async () => {
    const db = fakeDb({})
    signIn(db)
    const response = await DELETE(new Request(url('all=true'), { method: 'DELETE' }))
    expect(response.status).toBe(200)
    const deletes = db.calls.filter((call) => call.op === 'delete')
    expect(deletes).toHaveLength(3)
    for (const call of deletes) expect(call.filters).toEqual([['user_id', 'owner-1']])
  })

  it('refuses a delete with no target, and unauthenticated deletes', async () => {
    signIn(fakeDb({}))
    expect((await DELETE(new Request(url(''), { method: 'DELETE' }))).status).toBe(400)
    vi.mocked(authenticateRequest).mockResolvedValue(null)
    expect((await DELETE(new Request(url('all=true'), { method: 'DELETE' }))).status).toBe(401)
  })

  it('lists chats by last activity from the sessions table', async () => {
    const db = fakeDb({
      assistant_chat_sessions: { data: [
        { id: CHAT, title: 'Plan Friday', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-09T00:00:00Z' },
        { id: 'empty-chat', title: 'Gone', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-08T00:00:00Z' },
      ] },
      assistant_messages: { data: [
        { session_id: CHAT, role: 'assistant', content: 'Added.', created_at: '2026-12-09T00:00:00Z' },
        { session_id: CHAT, role: 'user', content: 'Plan Friday', created_at: '2026-12-01T00:00:00Z' },
      ] },
    })
    signIn(db)
    const data = await (await GET(new Request(url('view=threads&limit=30')))).json()
    expect(data.threads).toEqual([{
      session_id: CHAT, title: 'Plan Friday', created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-09T00:00:00Z',
      last_message: 'Added.', last_role: 'assistant', message_count: 2,
    }])
    expect(db.calls.find((call) => call.table === 'assistant_chat_sessions')?.filters).toContainEqual(['user_id', 'owner-1'])
  })

  it('falls back to grouping messages before the sessions migration runs', async () => {
    const db = fakeDb({
      assistant_chat_sessions: { error: { code: '42P01', message: 'relation does not exist' } },
      assistant_messages: { data: [{ id: '1', role: 'user', content: 'hi', created_at: '2026-12-09T00:00:00Z', session_id: CHAT }] },
    })
    signIn(db)
    const data = await (await GET(new Request(url('view=threads')))).json()
    expect(data.threads).toEqual([expect.objectContaining({ session_id: CHAT, message_count: 1 })])
  })

  it('clears the pending card of one chat', async () => {
    const db = fakeDb({})
    signIn(db)
    const response = await PATCH(new Request(url(''), { method: 'PATCH', body: JSON.stringify({ session_id: CHAT, pending_state: null }) }))
    expect(response.status).toBe(200)
    const update = db.calls.find((call) => call.op === 'update')
    expect(update?.filters).toEqual([['user_id', 'owner-1'], ['id', CHAT]])
  })
})

describe('schedule route uses server conversations', () => {
  it('routes POST through withServerConversation', () => {
    const source = readFileSync(path.resolve(__dirname, '../schedule/route.ts'), 'utf8')
    // POST may also wrap the turn in runAsAgent (SEC-015); it must still go
    // through withServerConversation.
    expect(source).toMatch(/export async function POST\(req: Request\) \{[^}]*\bwithServerConversation\(req, handleSchedulePost\)/)
  })
})
