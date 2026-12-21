import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The model ranker is reachable, and only when asked for.
 *
 * `rankProposalSlots` defaults `enableModel` to false, and the negotiator never
 * passed it — so `LlmSlotRanker` was never constructed and no model ranking had
 * ever happened in production, for any provider. These assert both halves of the
 * fix: the flag reaches the ranker when set, and stays off otherwise.
 *
 * Kept apart from negotiator.test.ts because it mocks the ranking module, which
 * those tests deliberately run for real.
 */

const rankProposalSlots = vi.hoisted(() => vi.fn())

vi.mock('./proposalRanking', () => ({ rankProposalSlots }))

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

vi.mock('./messenger', () => ({
  sendAgentMessage: vi.fn(),
  getPendingMessages: vi.fn(),
  markMessageProcessed: vi.fn(),
  getConversationMessages: vi.fn(),
  AgentMessenger: class {
    send = vi.fn()
    markProcessed = vi.fn()
    getConversation = vi.fn()
  },
}))

vi.mock('@/lib/gatekeeper/alternativeFinder', () => {
  const findAlternativeTimes = vi.fn()
  return { findAlternativeTimes, AlternativeTimeFinder: class { find = findAlternativeTimes } }
})

vi.mock('@/lib/gatekeeper/scorer', () => {
  const scoreMeetingRequest = vi.fn()
  return { scoreMeetingRequest, MeetingScorer: class { score = scoreMeetingRequest } }
})

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: vi.fn() }) }))

import { initiateMeetingNegotiation } from './negotiator'
import { getOrCreateAgentProfile, resolveAgentByEmail } from './identity'
import { findAlternativeTimes } from '@/lib/gatekeeper/alternativeFinder'

const SLOT = { start: '2026-03-05T10:00:00Z', end: '2026-03-05T10:30:00Z' }

function chain(data: unknown = null) {
  const c: any = {}
  for (const m of ['select', 'eq', 'in', 'gte', 'lte', 'lt', 'gt', 'order', 'limit', 'insert', 'update', 'is', 'ilike']) {
    c[m] = vi.fn().mockReturnValue(c)
  }
  c.single = vi.fn().mockResolvedValue({ data, error: null })
  c.maybeSingle = vi.fn().mockResolvedValue({ data, error: null })
  c.then = vi.fn((cb: (v: unknown) => unknown) =>
    Promise.resolve(cb({ data: Array.isArray(data) ? data : data ? [data] : [], error: null })))
  return c
}

const originalFlag = process.env.AGENT_RANKER_ENABLED

beforeEach(() => {
  vi.clearAllMocks()
  rankProposalSlots.mockResolvedValue({ slots: [SLOT] })
  vi.mocked(getOrCreateAgentProfile).mockResolvedValue({
    id: 'agent-a', userId: 'user-a', displayName: 'Alice AI', preferences: {}, autoAcceptThreshold: 0.8,
  } as never)
  vi.mocked(resolveAgentByEmail).mockResolvedValue(null)
  vi.mocked(findAlternativeTimes).mockReturnValue([SLOT] as never)
})

afterEach(() => {
  if (originalFlag === undefined) delete process.env.AGENT_RANKER_ENABLED
  else process.env.AGENT_RANKER_ENABLED = originalFlag
})

async function negotiate() {
  const supabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'user_events') return chain([])
      if (table === 'agent_booking_negotiations') return chain({ id: 'booking-1' })
      return chain()
    }),
  }
  await initiateMeetingNegotiation(supabase, 'user-a', 'nobody@external.com', {
    title: 'Sync',
    durationMinutes: 30,
  })
  return rankProposalSlots.mock.calls[0]?.[0]
}

describe('model ranker gate', () => {
  it('TC-NGR-01: AGENT_RANKER_ENABLED=1 reaches the ranker', async () => {
    process.env.AGENT_RANKER_ENABLED = '1'
    expect((await negotiate())?.enableModel).toBe(true)
  })

  it('TC-NGR-02: unset leaves negotiation on the deterministic rules', async () => {
    delete process.env.AGENT_RANKER_ENABLED
    expect((await negotiate())?.enableModel).toBe(false)
  })

  it('TC-NGR-03: any other value is off, not on', async () => {
    // A half-set flag ("true", "yes", "0") must not start spending model calls
    // on every negotiation.
    for (const value of ['0', 'true', 'yes', '']) {
      vi.clearAllMocks()
      rankProposalSlots.mockResolvedValue({ slots: [SLOT] })
      vi.mocked(getOrCreateAgentProfile).mockResolvedValue({
        id: 'agent-a', userId: 'user-a', displayName: 'Alice AI', preferences: {}, autoAcceptThreshold: 0.8,
      } as never)
      vi.mocked(resolveAgentByEmail).mockResolvedValue(null)
      vi.mocked(findAlternativeTimes).mockReturnValue([SLOT] as never)
      process.env.AGENT_RANKER_ENABLED = value
      expect((await negotiate())?.enableModel, value).toBe(false)
    }
  })
})
