import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockEnqueueNotification = vi.fn()
vi.mock('@/lib/notifications/contactNotifications', () => ({
  enqueueContactNotification: (...args: unknown[]) => mockEnqueueNotification(...args),
}))

// Recipient settings are read with the admin client: the sender's own session
// cannot read another user's settings under RLS.
const mockRecipientSettings = vi.fn()
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      const chain: any = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.maybeSingle = async () => mockRecipientSettings()
      return chain
    },
  }),
}))

import {
  sendAgentMessage,
  getPendingMessages,
  getRecentMessages,
  markMessageProcessed,
  getConversationMessages,
  expireOldMessages,
  AgentMessenger,
} from './messenger'

// ── Helpers ──────────────────────────────────────────────────────────────

function createMockSupabase(options: {
  insertData?: Record<string, unknown> | null
  insertError?: { message: string } | null
  selectData?: Record<string, unknown>[] | null
  selectError?: { message: string } | null
  updateError?: { message: string } | null
  updateData?: Record<string, unknown>[] | null
} = {}) {
  const supabase: any = {
    from: vi.fn(() => {
      const unified: any = {}
      const methods = ['insert', 'select', 'update', 'eq', 'lt', 'order', 'limit', 'in']
      for (const m of methods) unified[m] = vi.fn().mockReturnValue(unified)
      unified.single = vi.fn().mockResolvedValue({
        data: options.insertData ?? null,
        error: options.insertError ?? null,
      })
      // Make it thenable for queries without .single()
      unified.then = vi.fn((resolve: Function) => Promise.resolve(resolve({
        data: options.selectData ?? options.updateData ?? [],
        error: options.selectError ?? options.updateError ?? null,
      })))
      return unified
    }),
  }

  return supabase
}

const SAMPLE_ROW = {
  id: 'msg-001',
  conversation_id: 'conv-001',
  from_agent_id: 'agent-a',
  to_agent_id: 'agent-b',
  message_type: 'meeting_proposal',
  payload: { title: 'Sync', durationMinutes: 30 },
  status: 'pending',
  requires_user_confirmation: false,
  user_confirmed: null,
  expires_at: '2026-03-05T00:00:00Z',
  created_at: '2026-03-02T10:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  mockEnqueueNotification.mockResolvedValue(undefined)
  mockRecipientSettings.mockResolvedValue({ data: null, error: { message: 'unavailable' } })
})

describe('sendAgentMessage', () => {
  it('TC-MG-01: inserts row with correct fields', async () => {
    const supabase = createMockSupabase({ insertData: SAMPLE_ROW })

    const result = await sendAgentMessage(
      supabase, 'agent-a', 'agent-b', 'conv-001',
      'meeting_proposal', { title: 'Sync', durationMinutes: 30 }
    )

    expect(result.id).toBe('msg-001')
    expect(result.conversationId).toBe('conv-001')
    expect(result.messageType).toBe('meeting_proposal')
    expect(supabase.from).toHaveBeenCalledWith('agent_messages')
  })

  it('TC-MG-02: throws on DB error', async () => {
    const supabase = createMockSupabase({
      insertError: { message: 'insert failed' },
    })

    await expect(
      sendAgentMessage(supabase, 'a', 'b', 'c', 'meeting_proposal', {})
    ).rejects.toThrow('Failed to send agent message: insert failed')
  })

  it('TC-MG-03: default expiry is 72 hours', async () => {
    const before = Date.now()
    const supabase = createMockSupabase({ insertData: SAMPLE_ROW })

    await sendAgentMessage(supabase, 'a', 'b', 'c', 'meeting_proposal', {})

    // Verify the insert was called
    const fromCall = supabase.from.mock.results[0].value
    const insertCall = fromCall.insert.mock.calls[0][0]
    const expiresAt = new Date(insertCall.expires_at).getTime()
    const expectedMin = before + 71 * 3600000 // just under 72h
    const expectedMax = before + 73 * 3600000 // just over 72h
    expect(expiresAt).toBeGreaterThan(expectedMin)
    expect(expiresAt).toBeLessThan(expectedMax)
  })

  it('TC-MG-04: custom expiresInHours sets correct expiry', async () => {
    const before = Date.now()
    const supabase = createMockSupabase({ insertData: SAMPLE_ROW })

    await sendAgentMessage(supabase, 'a', 'b', 'c', 'meeting_proposal', {},
      { expiresInHours: 24 })

    const fromCall = supabase.from.mock.results[0].value
    const insertCall = fromCall.insert.mock.calls[0][0]
    const expiresAt = new Date(insertCall.expires_at).getTime()
    expect(expiresAt).toBeGreaterThan(before + 23 * 3600000)
    expect(expiresAt).toBeLessThan(before + 25 * 3600000)
  })

  it('TC-MG-04b: projects scheduling messages into the recipient notification queue', async () => {
    const insertChain: any = {}
    insertChain.insert = vi.fn(() => insertChain)
    insertChain.select = vi.fn(() => insertChain)
    insertChain.single = vi.fn().mockResolvedValue({ data: SAMPLE_ROW, error: null })
    const profilesChain: any = {}
    profilesChain.select = vi.fn(() => profilesChain)
    profilesChain.in = vi.fn().mockResolvedValue({
      data: [
        { id: 'agent-a', user_id: 'user-a', display_name: 'Alice' },
        { id: 'agent-b', user_id: 'user-b', display_name: 'Bob' },
      ],
      error: null,
    })
    const supabase: any = {
      from: vi.fn((table: string) => table === 'agent_messages' ? insertChain : profilesChain),
    }

    await sendAgentMessage(
      supabase,
      'agent-a',
      'agent-b',
      'conv-001',
      'meeting_proposal',
      { title: 'Sync', durationMinutes: 30, proposedTimes: [], urgency: 'normal' },
    )

    expect(mockEnqueueNotification).toHaveBeenCalledWith({
      type: 'a2a_meeting_proposal',
      target: { userId: 'user-b', entityId: 'msg-001' },
      peerName: 'Alice',
      detail: 'Sync',
      // Delivery settings are looked up so the owner's own channel choices
      // apply; null here means unavailable, which falls back to in-app + push.
      recipient: null,
      source: 'platform_agent',
    })
  })

  it('TC-MG-04c: passes the recipient\'s own delivery settings (read with the admin client) for accept/decline/counter/cancel', async () => {
    const settings = { notify_in_app: true, notify_push: false, notify_email: true, notify_sms: false }
    mockRecipientSettings.mockResolvedValue({ data: settings, error: null })
    const insertChain: any = {}
    insertChain.insert = vi.fn(() => insertChain)
    insertChain.select = vi.fn(() => insertChain)
    insertChain.single = vi.fn().mockResolvedValue({ data: { ...SAMPLE_ROW, message_type: 'counter_proposal', payload: { title: 'Sync', alternativeTimes: [{ start: '2027-01-01T17:00:00Z', end: '2027-01-01T17:30:00Z' }] } }, error: null })
    const profilesChain: any = {}
    profilesChain.select = vi.fn(() => profilesChain)
    profilesChain.in = vi.fn().mockResolvedValue({
      data: [
        { id: 'agent-a', user_id: 'user-a', display_name: 'Alice' },
        { id: 'agent-b', user_id: 'user-b', display_name: 'Bob' },
      ],
      error: null,
    })
    const supabase: any = {
      from: vi.fn((table: string) => table === 'agent_messages' ? insertChain : profilesChain),
    }

    await sendAgentMessage(supabase, 'agent-a', 'agent-b', 'conv-001', 'counter_proposal', { proposedTimes: [] } as any)

    expect(mockEnqueueNotification).toHaveBeenCalledWith(expect.objectContaining({
      type: 'a2a_scheduling_update',
      decision: 'counter',
      target: { userId: 'user-b', entityId: 'msg-001' },
      detail: 'counter-proposed new times',
      proposal: { title: 'Sync', times: [{ start: '2027-01-01T17:00:00Z', end: '2027-01-01T17:30:00Z' }] },
      recipient: settings,
    }))
    // Never the sender's session client for the recipient's settings.
    expect(supabase.from).not.toHaveBeenCalledWith('user_settings')
  })

  it.each(['accept', 'decline', 'cancel'] as const)('marks %s updates as terminal even if the row has times', async decision => {
    const supabase = createMockSupabase({
      insertData: { ...SAMPLE_ROW, message_type: decision, payload: {
        alternativeTimes: [{ start: '2027-01-01T17:00:00Z', end: '2027-01-01T17:30:00Z' }],
      } },
      selectData: [{ id: 'agent-b', user_id: 'user-b', display_name: 'Bob' }],
    })
    await sendAgentMessage(supabase, 'agent-a', 'agent-b', 'conv-001', decision, { reason: 'Final reply' })
    const notice = mockEnqueueNotification.mock.calls[0][0]
    expect(notice).toMatchObject({ type: 'a2a_scheduling_update', decision })
    expect(notice).not.toHaveProperty('proposal')
  })
})
describe('getPendingMessages', () => {
  it('TC-MG-05: filters by agent and status', async () => {
    const supabase = createMockSupabase({ selectData: [SAMPLE_ROW] })

    const msgs = await getPendingMessages(supabase, 'agent-b')

    expect(msgs).toHaveLength(1)
    expect(msgs[0].toAgentId).toBe('agent-b')
    expect(msgs[0].status).toBe('pending')
  })
})

describe('getRecentMessages', () => {
  it('TC-MG-05b: returns bounded message history without changing the pending reader', async () => {
    const supabase = createMockSupabase({ selectData: [SAMPLE_ROW] })
    const messages = await getRecentMessages(supabase, 'agent-b', 500)
    const query = supabase.from.mock.results[0].value

    expect(messages).toHaveLength(1)
    expect(query.eq).toHaveBeenCalledWith('to_agent_id', 'agent-b')
    expect(query.limit).toHaveBeenCalledWith(100)
  })
})

describe('markMessageProcessed', () => {
  it('TC-MG-06: updates status to processed', async () => {
    const supabase = createMockSupabase({})

    // Should not throw
    await markMessageProcessed(supabase, 'msg-001')

    expect(supabase.from).toHaveBeenCalledWith('agent_messages')
  })

  it('TC-MG-06b: throws on update error', async () => {
    const supabase = createMockSupabase({
      updateError: { message: 'update failed' },
    })
    // markMessageProcessed checks error from update().eq() which resolves differently
    // The function uses await without .then(), so we need a different mock
    const chain: any = {}
    const methods = ['update', 'eq']
    for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain)
    // Make eq resolve with error
    chain.eq = vi.fn().mockResolvedValue({ error: { message: 'update failed' } })
    chain.update = vi.fn().mockReturnValue(chain)
    const sb: any = { from: vi.fn().mockReturnValue(chain) }

    await expect(markMessageProcessed(sb, 'msg-001'))
      .rejects.toThrow('Failed to mark message processed')
  })
})

describe('getConversationMessages', () => {
  it('TC-MG-07: returns ordered by created_at', async () => {
    const row2 = { ...SAMPLE_ROW, id: 'msg-002', created_at: '2026-03-02T11:00:00Z' }
    const supabase = createMockSupabase({ selectData: [SAMPLE_ROW, row2] })

    const msgs = await getConversationMessages(supabase, 'conv-001')

    expect(msgs).toHaveLength(2)
    expect(msgs[0].id).toBe('msg-001')
    expect(msgs[1].id).toBe('msg-002')
  })
})

describe('expireOldMessages', () => {
  it('TC-MG-08: returns count of expired rows', async () => {
    const supabase = createMockSupabase({
      updateData: [{ id: 'msg-x' }, { id: 'msg-y' }],
      selectData: [{ id: 'msg-x' }, { id: 'msg-y' }],
    })

    const count = await expireOldMessages(supabase)

    expect(count).toBe(2)
  })
})

describe('mapRow', () => {
  it('TC-MG-09: transforms snake_case to camelCase', async () => {
    const supabase = createMockSupabase({ insertData: SAMPLE_ROW })

    const msg = await sendAgentMessage(supabase, 'a', 'b', 'c', 'meeting_proposal', {})

    expect(msg.conversationId).toBe('conv-001')
    expect(msg.fromAgentId).toBe('agent-a')
    expect(msg.toAgentId).toBe('agent-b')
    expect(msg.messageType).toBe('meeting_proposal')
    expect(msg.requiresUserConfirmation).toBe(false)
    expect(msg.userConfirmed).toBeNull()
    expect(msg.expiresAt).toBe('2026-03-05T00:00:00Z')
    expect(msg.createdAt).toBe('2026-03-02T10:00:00Z')
  })
})

describe('AgentMessenger', () => {
  it('TC-MG-10: send/getPending/markProcessed/getConversation/expireOld delegate to the underlying functions', async () => {
    const supabase = createMockSupabase({
      insertData: SAMPLE_ROW,
      selectData: [SAMPLE_ROW],
      updateData: [{ id: 'msg-001' }],
    })
    const messenger = new AgentMessenger(supabase)

    const sent = await messenger.send('agent-a', 'agent-b', 'conv-001', 'meeting_proposal', { title: 'Sync', durationMinutes: 30 })
    expect(sent).toEqual(await sendAgentMessage(supabase, 'agent-a', 'agent-b', 'conv-001', 'meeting_proposal', { title: 'Sync', durationMinutes: 30 }))

    const pending = await messenger.getPending('agent-b')
    expect(pending).toEqual(await getPendingMessages(supabase, 'agent-b'))

    await expect(messenger.markProcessed('msg-001')).resolves.toBeUndefined()

    const conversation = await messenger.getConversation('conv-001')
    expect(conversation).toEqual(await getConversationMessages(supabase, 'conv-001'))

    const expiredCount = await messenger.expireOld()
    expect(expiredCount).toBe(await expireOldMessages(supabase))
  })
})
