import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const mockGetOrCreateProfile = vi.fn()
const mockGetPending = vi.fn()
const mockGetRecent = vi.fn()
const mockMarkProcessed = vi.fn()
const mockFrom = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => Promise.resolve({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  }),
}))

vi.mock('@/lib/agent/identity', () => ({
  AgentIdentityService: class {
    getOrCreateProfile = mockGetOrCreateProfile
  },
}))

vi.mock('@/lib/agent/messenger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/agent/messenger')>()
  return {
    ...actual,
    AgentMessenger: class {
      getPending = mockGetPending
      getRecent = mockGetRecent
      markProcessed = mockMarkProcessed
    },
  }
})

const mockServiceFrom = vi.fn()
vi.mock('@/lib/claw/serverDb', () => ({
  getClawServiceDb: () => ({ from: mockServiceFrom }),
}))

import { GET, PATCH } from './route'

const message = {
  id: '11111111-1111-4111-8111-111111111111',
  conversationId: '22222222-2222-4222-8222-222222222222',
  fromAgentId: '33333333-3333-4333-8333-333333333333',
  toAgentId: '44444444-4444-4444-8444-444444444444',
  messageType: 'meeting_proposal' as const,
  payload: { title: 'Anniversary dinner', durationMinutes: 90, proposedTimes: [] },
  status: 'pending' as const,
  requiresUserConfirmation: true,
  userConfirmed: null,
  expiresAt: null,
  trustLevel: 'confirm' as const,
  riskPolicy: 'static' as const,
  meta: {},
  createdAt: '2026-07-23T01:00:00.000Z',
}

function thenable(data: unknown, error: unknown = null) {
  const value = Promise.resolve({ data, error })
  return {
    then: value.then.bind(value),
  }
}

function inQuery(data: unknown) {
  return {
    select: vi.fn(() => ({
      in: vi.fn(() => thenable(data)),
    })),
  }
}

function inboundFeedQuery(data: unknown) {
  const query: any = {}
  query.select = vi.fn(() => query)
  query.eq = vi.fn(() => query)
  query.in = vi.fn(() => query)
  query.order = vi.fn(() => query)
  query.limit = vi.fn(() => thenable(data))
  return query
}

describe('/api/agent/messages', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockGetOrCreateProfile.mockResolvedValue({ id: message.toAgentId })
    mockGetPending.mockResolvedValue([message])
    mockGetRecent.mockResolvedValue([message])
    mockFrom.mockImplementation((table: string) => {
      if (table === 'agent_profiles') {
        return inQuery([{ id: message.fromAgentId, display_name: 'Alice' }])
      }
      if (table === 'agent_negotiations') {
        return inQuery([{
          id: '55555555-5555-4555-8555-555555555555',
          conversation_id: message.conversationId,
          subject: 'Anniversary dinner',
          status: 'open',
        }])
      }
      if (table === 'a2a_inbound_requests') {
        return inboundFeedQuery([])
      }
      if (table === 'claw_messages') {
        return inboundFeedQuery([])
      }
      throw new Error(`unexpected table ${table}`)
    })
  })

  it('preserves the legacy messages contract and adds the mobile projection', async () => {
    const response = await GET(new Request('http://localhost/api/agent/messages'))
    expect(response.status).toBe(200)
    const body = await response.json()

    expect(body.messages).toEqual([
      expect.objectContaining({
        id: message.id,
        fromDisplayName: 'Alice',
        negotiationId: '55555555-5555-4555-8555-555555555555',
      }),
    ])
    expect(body.notifications).toEqual([
      expect.objectContaining({
        id: message.id,
        type: 'meeting_proposal',
        peer_name: 'Alice',
        status: 'pending',
      }),
    ])
  })

  it('requires authentication before reading message state', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null })
    expect((await GET(new Request('http://localhost/api/agent/messages'))).status).toBe(401)
    expect(mockGetPending).not.toHaveBeenCalled()
  })

  it('includes an owned external A2A proposal in the additive mobile feed', async () => {
    mockGetRecent.mockResolvedValue([])
    const externalRow = {
      id: '66666666-6666-4666-8666-666666666666',
      local_did: 'did:local',
      peer_did: 'did:alice',
      skill: 'schedule_meeting',
      negotiation_id: '77777777-7777-4777-8777-777777777777',
      task_id: null,
      task_state: 'input-required',
      response: {},
      viewed_at: null,
      created_at: '2026-07-23T02:00:00.000Z',
    }
    const externalFeed = inboundFeedQuery([externalRow])
    mockFrom.mockImplementation((table: string) => {
      if (table === 'a2a_inbound_requests') {
        return externalFeed
      }
      if (table === 'agent_booking_negotiations') {
        return inQuery([{
          id: externalRow.negotiation_id,
          title: 'Anniversary dinner',
        }])
      }
      if (table === 'claw_agent_pairs') {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              in: vi.fn(() => thenable([{
                peer_did: 'did:alice',
                peer_human_name: 'Alice',
                peer_contact_email: 'alice@example.com',
              }])),
            })),
          })),
        }
      }
      throw new Error(`unexpected table ${table}`)
    })

    const response = await GET(new Request('http://localhost/api/agent/messages?status=all'))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      messages: [],
      notifications: [expect.objectContaining({
        id: externalRow.id,
        type: 'meeting_proposal',
        peer_name: 'Alice',
        summary: 'Proposed a meeting: Anniversary dinner',
        status: 'pending',
        payload: expect.objectContaining({ protocol: 'a2a', skill: 'schedule_meeting' }),
      })],
    })
    expect(externalFeed.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })

  it('marks only an owned platform-agent message as processed', async () => {
    const ownedQuery: any = {}
    ownedQuery.select = vi.fn(() => ownedQuery)
    ownedQuery.eq = vi.fn(() => ownedQuery)
    ownedQuery.maybeSingle = vi.fn().mockResolvedValue({ data: { id: message.id }, error: null })
    mockFrom.mockReturnValue(ownedQuery)

    const response = await PATCH(new Request('http://localhost/api/agent/messages', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: message.id, status: 'processed' }),
    }))

    expect(response.status).toBe(200)
    expect(ownedQuery.eq).toHaveBeenCalledWith('to_agent_id', message.toAgentId)
    expect(mockMarkProcessed).toHaveBeenCalledWith(message.id)
  })

  it('acknowledges only an external A2A row owned by the authenticated user', async () => {
    const platformQuery: any = {}
    platformQuery.select = vi.fn(() => platformQuery)
    platformQuery.eq = vi.fn(() => platformQuery)
    platformQuery.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })

    const externalLookup: any = {}
    externalLookup.select = vi.fn(() => externalLookup)
    externalLookup.eq = vi.fn(() => externalLookup)
    externalLookup.maybeSingle = vi.fn().mockResolvedValue({ data: { id: 'external-1' }, error: null })

    const externalUpdate: any = {}
    externalUpdate.update = vi.fn(() => externalUpdate)
    externalUpdate.eq = vi.fn(() => externalUpdate)
    externalUpdate.then = (resolve: (value: unknown) => unknown) => (
      Promise.resolve({ error: null }).then(resolve)
    )

    let inboundCalls = 0
    mockFrom.mockImplementation((table: string) => {
      if (table === 'agent_messages') return platformQuery
      if (table === 'a2a_inbound_requests') {
        inboundCalls += 1
        return inboundCalls === 1 ? externalLookup : externalUpdate
      }
      throw new Error(`unexpected table ${table}`)
    })

    const response = await PATCH(new Request('http://localhost/api/agent/messages', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'external-1', status: 'processed' }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ updated: true, source: 'external_a2a' })
    expect(externalLookup.eq).toHaveBeenCalledWith('user_id', 'user-1')
    expect(externalUpdate.update).toHaveBeenCalledWith({ viewed_at: expect.any(String) })
    expect(externalUpdate.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })

  it('TC-CIF-06: shows a Clawdentity inbox message in the Agent Messages feed (AGT-017)', async () => {
    mockGetRecent.mockResolvedValue([])
    const pairQuery: any = {}
    pairQuery.select = vi.fn(() => pairQuery)
    pairQuery.eq = vi.fn(() => pairQuery)
    pairQuery.in = vi.fn(() => thenable([{ peer_did: 'did:sam', peer_human_name: 'Sam' }]))
    mockFrom.mockImplementation((table: string) => {
      if (table === 'a2a_inbound_requests') return inboundFeedQuery([])
      if (table === 'claw_messages') {
        return inboundFeedQuery([{
          id: 'claw-1', from_did: 'did:sam', content_type: 'application/json',
          payload: { performative: 'propose', text: 'Lunch Friday?', negotiation_id: 'n-evil' },
          status: 'received', created_at: '2026-11-21T20:00:00Z',
        }])
      }
      if (table === 'claw_agent_pairs') return pairQuery
      throw new Error(`unexpected table ${table}`)
    })

    const response = await GET(new Request('http://localhost/api/agent/messages?status=all'))
    const body = await response.json()

    expect(body.notifications).toEqual([{
      id: 'claw-1',
      type: 'agent_message',
      peer_name: 'Sam',
      summary: 'Sent a message: "Lunch Friday?"',
      created_at: '2026-11-21T20:00:00Z',
      status: 'pending',
      payload: { protocol: 'claw' },
    }])
  })

  it('TC-CIF-07: opening a Clawdentity inbox message marks it read for its owner only (AGT-017)', async () => {
    const notFound: any = {}
    notFound.select = vi.fn(() => notFound)
    notFound.eq = vi.fn(() => notFound)
    notFound.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    mockFrom.mockImplementation(() => notFound)

    const clawUpdate: any = {}
    clawUpdate.update = vi.fn(() => clawUpdate)
    clawUpdate.eq = vi.fn(() => clawUpdate)
    clawUpdate.select = vi.fn(() => clawUpdate)
    clawUpdate.maybeSingle = vi.fn().mockResolvedValue({ data: { id: 'claw-1' }, error: null })
    mockServiceFrom.mockReturnValue(clawUpdate)

    const response = await PATCH(new Request('http://localhost/api/agent/messages', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'claw-1', status: 'processed' }),
    }))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ updated: true, source: 'claw_inbox' })
    expect(mockServiceFrom).toHaveBeenCalledWith('claw_messages')
    expect(clawUpdate.update).toHaveBeenCalledWith({ status: 'processed' })
    expect(clawUpdate.eq).toHaveBeenCalledWith('user_id', 'user-1')
  })

  it('TC-CIF-08: an id that is nobody\'s inbox message is still 404', async () => {
    const notFound: any = {}
    notFound.select = vi.fn(() => notFound)
    notFound.eq = vi.fn(() => notFound)
    notFound.update = vi.fn(() => notFound)
    notFound.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    mockFrom.mockImplementation(() => notFound)
    mockServiceFrom.mockReturnValue(notFound)

    const response = await PATCH(new Request('http://localhost/api/agent/messages', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'nope', status: 'processed' }),
    }))
    expect(response.status).toBe(404)
  })
})
