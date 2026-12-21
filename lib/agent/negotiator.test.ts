import { describe, it, expect, vi, beforeEach } from 'vitest'
import { initiateMeetingNegotiation, processIncomingMessage, handleUserDecision, NegotiationEngine } from './negotiator'

// ── Mock helpers ────────────────────────────────────────────────────────

// We need to mock the modules that negotiator imports
vi.mock('./identity', () => {
  const getOrCreateAgentProfile = vi.fn()
  const resolveAgentByEmail = vi.fn()
  return {
    getOrCreateAgentProfile,
    resolveAgentByEmail,
    AgentIdentityService: class {
      getOrCreateProfile = getOrCreateAgentProfile
      resolveByEmail = resolveAgentByEmail
    },
  }
})

vi.mock('./messenger', () => {
  const sendAgentMessage = vi.fn()
  const markMessageProcessed = vi.fn()
  const getConversationMessages = vi.fn()
  return {
    sendAgentMessage,
    getPendingMessages: vi.fn(),
    markMessageProcessed,
    getConversationMessages,
    AgentMessenger: class {
      constructor(private readonly db: unknown) {}
      send = (...args: any[]) => sendAgentMessage(this.db, ...args)
      markProcessed = markMessageProcessed
      getConversation = getConversationMessages
    },
  }
})

vi.mock('@/lib/gatekeeper/alternativeFinder', () => {
  const findAlternativeTimes = vi.fn()
  return {
    findAlternativeTimes,
    AlternativeTimeFinder: class {
      find = findAlternativeTimes
    },
  }
})

vi.mock('@/lib/gatekeeper/scorer', () => {
  const scoreMeetingRequest = vi.fn()
  return {
    scoreMeetingRequest,
    MeetingScorer: class {
      score = scoreMeetingRequest
    },
  }
})

import { getOrCreateAgentProfile, resolveAgentByEmail } from './identity'
import { sendAgentMessage, markMessageProcessed } from './messenger'
import { findAlternativeTimes } from '@/lib/gatekeeper/alternativeFinder'
import { scoreMeetingRequest } from '@/lib/gatekeeper/scorer'

const providerMocks = vi.hoisted(() => ({
  resolveDestinations: vi.fn(),
  createReplicas: vi.fn(),
  adminFrom: vi.fn(),
}))

vi.mock('@/lib/scheduling/providerDestinations', () => ({
  resolveCalendarDestinations: providerMocks.resolveDestinations,
  createProviderReplicas: providerMocks.createReplicas,
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: providerMocks.adminFrom }),
}))

const reminderMocks = vi.hoisted(() => ({
  defaultSchedule: vi.fn(async () => [] as Array<{ offset_minutes: number }>),
  enqueue: vi.fn(async () => null),
}))

vi.mock('@/lib/notifications/newEventReminders', () => ({
  defaultScheduleForNewEvent: reminderMocks.defaultSchedule,
  enqueueNewEventReminders: reminderMocks.enqueue,
}))

const { holdProposal } = vi.hoisted(() => ({ holdProposal: vi.fn() }))
vi.mock('@/lib/mail/heldEmails', () => ({ heldEmailDesk: () => ({ hold: holdProposal }) }))

const AGENT_A = { id: 'agent-a', userId: 'user-a', displayName: 'Alice AI', preferences: {}, autoAcceptThreshold: 0.8 }
const AGENT_B = { id: 'agent-b', userId: 'user-b', displayName: 'Bob AI', preferences: {}, autoAcceptThreshold: 0.8 }

function createChain(data: unknown = null, error: unknown = null) {
  const chain: any = {}
  const methods = ['select', 'eq', 'in', 'gte', 'lte', 'lt', 'gt', 'order', 'limit', 'insert', 'update', 'is', 'ilike']
  for (const m of methods) chain[m] = vi.fn().mockReturnValue(chain)
  chain.single = vi.fn().mockResolvedValue({ data, error })
  chain.maybeSingle = vi.fn().mockResolvedValue({ data, error })
  // Make thenable for queries without .single()
  chain.then = vi.fn((cb: Function) => Promise.resolve(cb({ data: Array.isArray(data) ? data : data ? [data] : [], error })))
  return chain
}

beforeEach(() => {
  vi.clearAllMocks()
})

// ── initiateMeetingNegotiation ──────────────────────────────────────────

describe('initiateMeetingNegotiation', () => {
  it('TC-NG-01: off-platform target returns email_fallback', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_A)
    vi.mocked(resolveAgentByEmail).mockResolvedValue(null)
    vi.mocked(findAlternativeTimes).mockReturnValue([
      { start: '2026-03-05T10:00:00Z', end: '2026-03-05T10:30:00Z' },
    ])

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'user_events') return createChain([])
        if (table === 'agent_booking_negotiations') return createChain({ id: 'booking-1' })
        return createChain()
      }),
    }

    const result = await initiateMeetingNegotiation(supabase, 'user-a', 'nobody@external.com', {
      title: 'Sync',
      durationMinutes: 30,
    })

    expect(result.status).toBe('email_fallback')
    expect(result.message).toContain('not on the platform')
  })

  it('TC-NG-01b: requireEmailConfirmation defers the send instead of emailing immediately', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_A)
    vi.mocked(resolveAgentByEmail).mockResolvedValue(null)
    vi.mocked(findAlternativeTimes).mockReturnValue([
      { start: '2026-03-05T10:00:00Z', end: '2026-03-05T10:30:00Z' },
    ])

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'user_events') return createChain([])
        if (table === 'agent_booking_negotiations') return createChain({ id: 'booking-1' })
        return createChain()
      }),
    }

    const result = await initiateMeetingNegotiation(supabase, 'user-a', 'nobody@external.com', {
      title: 'Sync',
      durationMinutes: 30,
    }, { requireEmailConfirmation: true })

    expect(result.status).toBe('email_fallback_pending')
    expect(result.pendingEmail?.targetEmail).toBe('nobody@external.com')
    expect(result.pendingEmail?.freeSlotCount).toBe(1)
    expect(result.message).not.toContain('Sent an email')
  })

  it('holds the proposal when chat confirmation reaches the email action', async () => {
    const db = { from: vi.fn(() => createChain({ id: 'google', user_id: 'user-a', access_token: 'token' })) } as any
    const proposal = { targetEmail: 'guest@example.com', subject: 'Meet Friday?', body: 'How about Friday?', freeSlotCount: 1 }
    const engine = new NegotiationEngine(db)

    await expect(engine.sendNegotiationProposalEmail('user-a', proposal)).resolves.toEqual({ sent: false, held: true })
    expect(holdProposal).toHaveBeenCalledWith('user-a', 'agent_negotiation', expect.objectContaining({
      provider: 'google', to: ['guest@example.com'], subject: proposal.subject, body: proposal.body,
    }))
  })

  it('TC-NG-02: on-platform target sends proposal', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_A)
    vi.mocked(resolveAgentByEmail).mockResolvedValue(AGENT_B)
    vi.mocked(findAlternativeTimes).mockReturnValue([
      { start: '2026-03-05T10:00:00Z', end: '2026-03-05T10:30:00Z' },
    ])
    vi.mocked(sendAgentMessage).mockResolvedValue({} as any)

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'user_events') return createChain([])
        if (table === 'agent_negotiations') return createChain({ id: 'neg-1' })
        return createChain()
      }),
    }

    const result = await initiateMeetingNegotiation(supabase, 'user-a', 'bob@example.com', {
      title: 'Sync',
      durationMinutes: 30,
    })

    expect(result.status).toBe('proposal_sent')
    expect(result.negotiationId).toBe('neg-1')
    expect(sendAgentMessage).toHaveBeenCalledWith(
      supabase,
      'agent-a',
      'agent-b',
      expect.any(String),
      'meeting_proposal',
      expect.any(Object),
      expect.objectContaining({ expiresInHours: 72, requiresConfirmation: true }),
    )
  })

  it('TC-NG-02b: applies preferred time-of-day finder preferences', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_A)
    vi.mocked(resolveAgentByEmail).mockResolvedValue(AGENT_B)
    vi.mocked(findAlternativeTimes).mockReturnValue([
      { start: '2026-03-05T13:00:00Z', end: '2026-03-05T13:30:00Z' },
    ])
    vi.mocked(sendAgentMessage).mockResolvedValue({} as any)

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'user_events') return createChain([])
        if (table === 'agent_negotiations') return createChain({ id: 'neg-2' })
        return createChain()
      }),
    }

    await initiateMeetingNegotiation(supabase, 'user-a', 'bob@example.com', {
      title: 'Sync',
      durationMinutes: 30,
      preferredTimeOfDay: 'afternoon',
    })

    expect(findAlternativeTimes).toHaveBeenCalledWith(
      [],
      30,
      expect.any(Object),
      expect.objectContaining({
        maxResults: 5,
        workingHoursStart: 12,
        workingHoursEnd: 17,
      }),
    )
  })

  it('TC-NG-03: no free slots returns error', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_A)
    vi.mocked(resolveAgentByEmail).mockResolvedValue(AGENT_B)
    vi.mocked(findAlternativeTimes).mockReturnValue([])

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'user_events') return createChain([])
        return createChain()
      }),
    }

    const result = await initiateMeetingNegotiation(supabase, 'user-a', 'bob@example.com', {
      title: 'Sync',
      durationMinutes: 30,
    })

    expect(result.status).toBe('error')
    expect(result.message).toContain('No available time slots')
  })
})

// ── processIncomingMessage ──────────────────────────────────────────────

describe('processIncomingMessage', () => {
  const acceptedEvent = {
    id: 'event-a', title: 'Project sync', description: null, location: null,
    start_time: '2026-03-05T10:00:00Z', end_time: '2026-03-05T10:30:00Z',
    status: 'confirmed', all_day: false, recurrence_rule: null, version: 1,
  }

  function acceptedMessageSupabase(conferencing: 'meet' | 'zoom') {
    const userEvents = createChain(acceptedEvent)
    return {
      supabase: {
        from: vi.fn((table: string) => {
          if (table === 'agent_messages') return createChain({
            id: 'accept-1', conversation_id: 'conv-accept', from_agent_id: 'agent-b',
            to_agent_id: 'agent-a', message_type: 'accept', status: 'pending',
            payload: {
              acceptedTime: { start: acceptedEvent.start_time, end: acceptedEvent.end_time },
              eventId: 'untrusted-payload-event', conferencing,
            },
          })
          if (table === 'agent_negotiations') return createChain({
            id: 'neg-accept', conversation_id: 'conv-accept', subject: acceptedEvent.title,
            initiator_agent_id: 'agent-a', responder_agent_id: 'agent-b',
            resulting_event_ids: ['event-b', 'event-a'],
          })
          if (table === 'agent_profiles') return createChain({
            id: 'agent-a', user_id: 'user-a', auto_accept_threshold: 0.8,
          })
          if (table === 'user_events') return userEvents
          return createChain()
        }),
      } as any,
      userEvents,
    }
  }

  it('reuses the initiator event and attaches the requested Meet link', async () => {
    vi.mocked(markMessageProcessed).mockResolvedValue(undefined)
    providerMocks.resolveDestinations.mockResolvedValue({
      calendars: [{
        id: 'google-calendar', connectionId: 'google-connection', externalId: 'primary',
        name: 'Google', provider: 'google', isPrimary: true, isWriteDefault: true,
      }],
      warnings: [], mode: 'explicit_providers', unsatisfiedDestinationCount: 0,
    })
    providerMocks.createReplicas.mockResolvedValue([{
      calendar_id: 'google-calendar', calendar_name: 'Google', provider: 'google',
      state: 'synced', external_event_id: 'google-event', provider_link: 'https://calendar.google.com',
      warnings: [], error: null,
      conferencing: {
        type: 'meet', conferenceLink: 'https://meet.google.com/abc', conferenceId: 'abc',
        conferenceHostLink: null, conferenceMetadata: {}, status: 'success', error: null,
      },
    }])
    const adminEvents = createChain()
    providerMocks.adminFrom.mockReturnValue(adminEvents)
    const { supabase, userEvents } = acceptedMessageSupabase('meet')

    const result = await processIncomingMessage(supabase, 'agent-a', 'accept-1')

    expect(result.action).toBe('auto_accepted')
    expect(result.eventIds).toEqual(['event-b', 'event-a'])
    expect(result.response).toContain('Google Meet link created')
    expect(userEvents.insert).not.toHaveBeenCalled()
    expect(providerMocks.createReplicas).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      commandId: 'agent-negotiation:conv-accept:conference',
      addMeet: true,
      addTeams: false,
      event: expect.objectContaining({ id: 'event-a' }),
    }))
    expect(adminEvents.in).toHaveBeenCalledWith('id', ['event-b', 'event-a'])
  })

  it('TC-NG-REM-012: a newly negotiated event takes the owner default reminder and is enqueued', async () => {
    vi.mocked(markMessageProcessed).mockResolvedValue(undefined)
    reminderMocks.defaultSchedule.mockResolvedValueOnce([{ offset_minutes: 15 }])
    const { supabase, userEvents } = acceptedMessageSupabase('zoom')
    // No existing event: the lookup misses, so the accept path inserts one.
    userEvents.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    supabase.from.mockImplementation((table: string) => {
      if (table === 'agent_negotiations') return createChain({
        id: 'neg-accept', conversation_id: 'conv-accept', subject: acceptedEvent.title,
        initiator_agent_id: 'agent-a', responder_agent_id: 'agent-b', resulting_event_ids: [],
      })
      if (table === 'agent_messages') return createChain({
        id: 'accept-1', conversation_id: 'conv-accept', from_agent_id: 'agent-b',
        to_agent_id: 'agent-a', message_type: 'accept', status: 'pending',
        payload: { acceptedTime: { start: acceptedEvent.start_time, end: acceptedEvent.end_time } },
      })
      if (table === 'agent_profiles') return createChain({ id: 'agent-a', user_id: 'user-a', auto_accept_threshold: 0.8 })
      if (table === 'user_events') return userEvents
      return createChain()
    })

    await processIncomingMessage(supabase, 'agent-a', 'accept-1')

    // Regression: the insert omitted reminder_schedule, so the column default [] meant "never remind".
    expect(userEvents.insert).toHaveBeenCalledWith(expect.objectContaining({
      source: 'negotiation',
      reminder_schedule: [{ offset_minutes: 15 }],
    }))
    expect(reminderMocks.enqueue).toHaveBeenCalledWith(supabase, expect.objectContaining({
      id: 'event-a', user_id: 'user-a', reminder_schedule: [{ offset_minutes: 15 }],
    }))
  })

  it('states that Zoom is in progress without calling a provider or reporting a link', async () => {
    vi.mocked(markMessageProcessed).mockResolvedValue(undefined)
    const { supabase, userEvents } = acceptedMessageSupabase('zoom')

    const result = await processIncomingMessage(supabase, 'agent-a', 'accept-1')

    expect(result.action).toBe('auto_accepted')
    expect(result.response).toContain('Zoom link was not created')
    expect(result.response).toContain('still in progress')
    expect(userEvents.insert).not.toHaveBeenCalled()
    expect(providerMocks.resolveDestinations).not.toHaveBeenCalled()
    expect(providerMocks.createReplicas).not.toHaveBeenCalled()
  })

  it('TC-NG-07: handles decline message type', async () => {
    vi.mocked(markMessageProcessed).mockResolvedValue(undefined)

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'agent_messages') {
          return createChain({
            id: 'msg-1',
            conversation_id: 'conv-1',
            from_agent_id: 'agent-a',
            to_agent_id: 'agent-b',
            message_type: 'decline',
            payload: { reason: 'Too busy' },
            status: 'pending',
          })
        }
        if (table === 'agent_negotiations') {
          return createChain({
            id: 'neg-1',
            conversation_id: 'conv-1',
            status: 'open',
            subject: 'Meeting',
          })
        }
        if (table === 'agent_profiles') {
          return createChain({
            id: 'agent-b',
            user_id: 'user-b',
            auto_accept_threshold: 0.8,
          })
        }
        return createChain()
      }),
    }

    const result = await processIncomingMessage(supabase, 'agent-b', 'msg-1')

    expect(result.action).toBe('declined')
    expect(result.response).toBe('Too busy')
  })

  it('TC-NG-08: handles cancel message type', async () => {
    vi.mocked(markMessageProcessed).mockResolvedValue(undefined)

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'agent_messages') {
          return createChain({
            id: 'msg-2',
            conversation_id: 'conv-2',
            from_agent_id: 'agent-a',
            to_agent_id: 'agent-b',
            message_type: 'cancel',
            payload: {},
            status: 'pending',
          })
        }
        if (table === 'agent_negotiations') {
          return createChain({
            id: 'neg-2',
            conversation_id: 'conv-2',
            status: 'open',
            subject: 'Cancelled meeting',
          })
        }
        if (table === 'agent_profiles') {
          return createChain({
            id: 'agent-b',
            user_id: 'user-b',
            auto_accept_threshold: 0.8,
          })
        }
        return createChain()
      }),
    }

    const result = await processIncomingMessage(supabase, 'agent-b', 'msg-2')

    expect(result.action).toBe('declined')
    expect(result.response).toContain('cancelled')
  })

  it('TC-NG-10: returns error when message not found', async () => {
    const supabase: any = {
      from: vi.fn(() => createChain(null, { message: 'not found' })),
    }

    const result = await processIncomingMessage(supabase, 'agent-b', 'nonexistent')

    expect(result.action).toBe('error')
    expect(result.response).toContain('not found')
  })
})

// ── handleUserDecision ──────────────────────────────────────────────────

describe('handleUserDecision', () => {

  it('IOS-023 NTF-024 refuses a time absent from the stored platform proposal', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_B)
    const db: any = { from: (table: string) => createChain(table === 'agent_messages'
      ? { to_agent_id: 'agent-b', status: 'pending', message_type: 'counter_proposal',
          payload: { alternativeTimes: [{ start: '2027-01-01T15:00:00Z', end: '2027-01-01T15:30:00Z' }] } }
      : { id: 'n', status: 'open' }) }
    const result = await new NegotiationEngine(db).handleUserDecision('user-b', 'msg-1', 'accept', undefined,
      { start: '2027-01-02T15:00:00Z', end: '2027-01-02T15:30:00Z' })
    expect(result).toEqual({ success: false, message: 'No time slot to accept' })
  })

  it('TC-NG-11: decline sends decline message', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_B)
    vi.mocked(sendAgentMessage).mockResolvedValue({} as any)

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'agent_messages') {
          const chain = createChain({
            id: 'msg-1',
            conversation_id: 'conv-1',
            from_agent_id: 'agent-a',
            to_agent_id: 'agent-b',
            status: 'pending', message_type: 'meeting_proposal',
            payload: { proposedTimes: [{ start: '2026-03-05T10:00:00Z', end: '2026-03-05T10:30:00Z' }] },
          })
          return chain
        }
        if (table === 'agent_negotiations') {
          return createChain({ id: 'neg-1', conversation_id: 'conv-1', subject: 'Sync', round_count: 0 })
        }
        return createChain()
      }),
    }

    const result = await handleUserDecision(supabase, 'user-b', 'msg-1', 'decline')

    expect(result.success).toBe(true)
    expect(result.message).toContain('declined')
    expect(sendAgentMessage).toHaveBeenCalled()
  })

  it('TC-NG-12: counter sends counter_proposal', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_B)
    vi.mocked(sendAgentMessage).mockResolvedValue({} as any)

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'agent_messages') {
          return createChain({
            id: 'msg-1',
            conversation_id: 'conv-1',
            from_agent_id: 'agent-a',
            to_agent_id: 'agent-b', status: 'pending', message_type: 'meeting_proposal',
            payload: { proposedTimes: [] },
          })
        }
        if (table === 'agent_negotiations') {
          return createChain({ id: 'neg-1', conversation_id: 'conv-1', subject: 'Sync', round_count: 0 })
        }
        return createChain()
      }),
    }

    const counterTimes = [
      { start: '2026-03-06T14:00:00Z', end: '2026-03-06T14:30:00Z' },
    ]

    const result = await handleUserDecision(supabase, 'user-b', 'msg-1', 'counter', counterTimes)

    expect(result.success).toBe(true)
    expect(result.message).toContain('Counter-proposal sent')
    expect(sendAgentMessage).toHaveBeenCalled()
  })

  it('TC-NG-13: counter without times fails', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_B)

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'agent_messages') {
          return createChain({
            id: 'msg-1',
            conversation_id: 'conv-1',
            from_agent_id: 'agent-a',
            to_agent_id: 'agent-b', status: 'pending', message_type: 'meeting_proposal',
            payload: { proposedTimes: [] },
          })
        }
        if (table === 'agent_negotiations') {
          return createChain({ id: 'neg-1', conversation_id: 'conv-1', subject: 'Sync' })
        }
        return createChain()
      }),
    }

    const result = await handleUserDecision(supabase, 'user-b', 'msg-1', 'counter')

    expect(result.success).toBe(false)
    expect(result.message).toContain('alternative times')
  })

  it('TC-NG-14: message not found returns failure', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_B)

    const supabase: any = {
      from: vi.fn(() => createChain(null)),
    }

    const result = await handleUserDecision(supabase, 'user-b', 'nonexistent', 'accept')

    expect(result.success).toBe(false)
    expect(result.message).toContain('not found')
  })
})

// ── NegotiationEngine ────────────────────────────────────────────────────

describe('NegotiationEngine', () => {
  it('TC-NG-15: initiateMeetingNegotiation/processIncomingMessage/handleUserDecision delegate to the underlying functions', async () => {
    vi.mocked(getOrCreateAgentProfile).mockResolvedValue(AGENT_A)
    vi.mocked(resolveAgentByEmail).mockResolvedValue(null)
    vi.mocked(findAlternativeTimes).mockReturnValue([
      { start: '2026-03-05T10:00:00Z', end: '2026-03-05T10:30:00Z' },
    ])

    const supabase: any = {
      from: vi.fn((table: string) => {
        if (table === 'user_events') return createChain([])
        if (table === 'agent_booking_negotiations') return createChain({ id: 'booking-1' })
        return createChain()
      }),
    }
    const engine = new NegotiationEngine(supabase)

    const initiated = await engine.initiateMeetingNegotiation('user-a', 'nobody@external.com', {
      title: 'Sync',
      durationMinutes: 30,
    })
    expect(initiated.status).toBe('email_fallback')

    const processed = await engine.processIncomingMessage('agent-b', 'nonexistent')
    expect(processed).toEqual(await processIncomingMessage(supabase, 'agent-b', 'nonexistent'))

    const decided = await engine.handleUserDecision('user-b', 'nonexistent', 'accept')
    expect(decided.success).toBe(false)
  })
})
