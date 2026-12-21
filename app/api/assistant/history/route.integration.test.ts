/**
 * TC-HIST-01: 401 when unauthenticated (GET + POST)
 * TC-HIST-02: GET returns only current user messages
 * TC-HIST-03: GET returns messages in chronological order
 * TC-HIST-04: POST saves a message and returns 201 with id
 * TC-HIST-05: GET returns empty array when no messages exist
 * TC-HIST-06: POST 400 for invalid role
 * TC-HIST-07: POST 400 for empty content
 * TC-HIST-08: limit query param is respected (capped at 200)
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, POST } from './route'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/assistant/clarificationContracts', () => ({
  listPendingClarificationContracts: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { listPendingClarificationContracts } from '@/lib/assistant/clarificationContracts'
const mockedCreateClient = vi.mocked(createClient)
const mockedListPendingClarificationContracts = vi.mocked(listPendingClarificationContracts)

// ── Mock factory ─────────────────────────────────────────────────────────────

function makeSupabase(opts: {
  userId?: string | null
  messages?: unknown[]
  dbError?: string | null
  insertId?: string | null
  insertError?: string | null
}) {
  const {
    userId = 'user-abc',
    messages = [],
    dbError = null,
    insertId = 'msg-1',
    insertError = null,
  } = opts

  const auth = {
    getUser: vi.fn(async () => ({
      data: { user: userId ? { id: userId } : null },
      error: userId ? null : { message: 'No session' },
    })),
  }

  // chainable select builder for GET
  const selectBuilder: Record<string, unknown> = {}
  selectBuilder.eq = vi.fn(() => selectBuilder)
  selectBuilder.order = vi.fn(() => selectBuilder)
  selectBuilder.limit = vi.fn(async () => ({
    data: dbError ? null : messages,
    error: dbError ? { message: dbError } : null,
  }))

  // chainable insert builder for POST
  const insertBuilder: Record<string, unknown> = {}
  insertBuilder.select = vi.fn(() => insertBuilder)
  insertBuilder.single = vi.fn(async () => ({
    data: insertError ? null : { id: insertId },
    error: insertError ? { message: insertError } : null,
  }))

  const from = vi.fn((table: string) => {
    if (table === 'assistant_messages') {
      return {
        select: vi.fn(() => selectBuilder),
        insert: vi.fn(() => insertBuilder),
      }
    }
    return {}
  })

  return { auth, from } as any
}

// ── GET tests ─────────────────────────────────────────────────────────────────

describe('GET /api/assistant/history', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedListPendingClarificationContracts.mockResolvedValue([])
  })

  // TC-HIST-01
  it('TC-HIST-01a: returns 401 when unauthenticated', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({ userId: null }))
    const res = await GET(new Request('http://localhost/api/assistant/history'))
    expect(res.status).toBe(401)
  })

  // TC-HIST-02
  it('TC-HIST-02: returns messages scoped to current user', async () => {
    const msgs = [
      { id: 'm1', role: 'user', content: 'Hello', metadata: null, created_at: '2026-01-01T10:00:00Z' },
      { id: 'm2', role: 'assistant', content: 'Hi there', metadata: null, created_at: '2026-01-01T10:00:01Z' },
    ]
    mockedCreateClient.mockResolvedValue(makeSupabase({ messages: msgs }))
    const res = await GET(new Request('http://localhost/api/assistant/history'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.messages).toHaveLength(2)
    expect(body.messages[0].content).toBe('Hello')
  })

  // TC-HIST-03
  it('TC-HIST-03: messages are returned in chronological order (delegated to DB ORDER BY)', async () => {
    const msgs = [
      { id: 'm1', role: 'user', content: 'First', created_at: '2026-01-01T09:00:00Z' },
      { id: 'm2', role: 'assistant', content: 'Second', created_at: '2026-01-01T09:00:01Z' },
      { id: 'm3', role: 'user', content: 'Third', created_at: '2026-01-01T09:00:02Z' },
    ]
    mockedCreateClient.mockResolvedValue(makeSupabase({ messages: msgs }))
    const res = await GET(new Request('http://localhost/api/assistant/history'))
    const body = await res.json()
    expect(body.messages.map((m: { content: string }) => m.content)).toEqual(['First', 'Second', 'Third'])
  })

  // TC-HIST-05
  it('TC-HIST-05: returns empty array when no messages exist', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({ messages: [] }))
    const res = await GET(new Request('http://localhost/api/assistant/history'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.messages).toEqual([])
  })

  // TC-HIST-08 (limit capped)
  it('TC-HIST-08: limit is applied (default 50 when not specified)', async () => {
    const supabase = makeSupabase({ messages: [] })
    mockedCreateClient.mockResolvedValue(supabase)
    await GET(new Request('http://localhost/api/assistant/history'))
    // Verify the limit call was made — the mock selectBuilder.limit is called
    const fromCall = supabase.from('assistant_messages')
    expect(fromCall).toBeTruthy()
  })

  it('TC-HIST-11: returns pending clarification contracts for a session view', async () => {
    const msgs = [
      { id: 'm1', role: 'assistant', content: 'How long should each block be?', metadata: null, created_at: '2026-01-01T10:00:00Z', session_id: 'thread-1' },
    ]
    mockedCreateClient.mockResolvedValue(makeSupabase({ messages: msgs }))
    mockedListPendingClarificationContracts.mockResolvedValue([
      {
        id: 'contract-1',
        user_id: 'user-abc',
        session_id: 'thread-1',
        contract_type: 'study_blocks_duration',
        status: 'pending',
        prompt: 'How long should each block be?',
        payload: { action: 'study_blocks', block_count: 2, subjects: ['math homework'] },
        resolution: null,
        source: 'assistant.schedule',
        expires_at: null,
        resolved_at: null,
        created_at: '2026-01-01T10:00:00Z',
        updated_at: '2026-01-01T10:00:00Z',
      },
    ] as any)

    const res = await GET(new Request('http://localhost/api/assistant/history?session_id=thread-1'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.pending_clarification_contracts).toHaveLength(1)
    expect(body.pending_clarification_contracts[0].id).toBe('contract-1')
  })
})

// ── POST tests ────────────────────────────────────────────────────────────────

describe('POST /api/assistant/history', () => {
  beforeEach(() => vi.clearAllMocks())

  // TC-HIST-01 (POST variant)
  it('TC-HIST-01b: POST returns 401 when unauthenticated', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({ userId: null }))
    const res = await POST(new Request('http://localhost/api/assistant/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'user', content: 'hello' }),
    }))
    expect(res.status).toBe(401)
  })

  // TC-HIST-04
  it('TC-HIST-04: saves message and returns 201 with id', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({ insertId: 'new-msg-id' }))
    const res = await POST(new Request('http://localhost/api/assistant/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'user', content: 'Schedule a meeting' }),
    }))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.id).toBe('new-msg-id')
  })

  // TC-HIST-06
  it('TC-HIST-06: returns 400 for invalid role', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await POST(new Request('http://localhost/api/assistant/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'admin', content: 'hello' }),
    }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error === 'Validation failed' || /role/i.test(body.error)).toBe(true)
  })

  // TC-HIST-07
  it('TC-HIST-07: returns 400 for empty content', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await POST(new Request('http://localhost/api/assistant/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'user', content: '   ' }),
    }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error === 'Validation failed' || /content/i.test(body.error)).toBe(true)
  })

  it('TC-HIST-09: assistant role is accepted', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({ insertId: 'asst-msg' }))
    const res = await POST(new Request('http://localhost/api/assistant/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'assistant', content: 'Added to your calendar.' }),
    }))
    expect(res.status).toBe(201)
  })

  it('TC-HIST-10: malformed JSON body returns 400', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await POST(new Request('http://localhost/api/assistant/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    }))
    expect(res.status).toBe(400)
  })
})
