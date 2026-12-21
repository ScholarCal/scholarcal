import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  startOutbound: vi.fn(),
  adminUpdates: [] as Array<Record<string, unknown>>,
  claimResult: { data: { id: 'job-1' } as unknown, error: null as unknown },
  job: {} as Record<string, unknown>,
  eventsError: null as unknown,
}))

vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: mocks.authenticateRequest }))
vi.mock('@/lib/a2a/outbound', () => ({ startOutboundA2ANegotiation: mocks.startOutbound }))
vi.mock('@/lib/scheduling/schedulingPreferences', () => ({
  DEFAULT_SCHEDULING_PREFERENCES: { bufferMinutes: 0, dayStartHour: 9, dayEndHour: 17 },
  loadSchedulingPreferences: vi.fn(async () => ({ bufferMinutes: 0, dayStartHour: 9, dayEndHour: 17 })),
}))
const buildCounterProposal = vi.hoisted(() => vi.fn(() => [{ start_time: '2026-11-20T15:00:00Z', end_time: '2026-11-20T15:30:00Z' }]))
vi.mock('@/lib/agent/counterProposal', () => ({ buildCounterProposal }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: () => {
      const chain: any = {}
      let update: Record<string, unknown> = {}
      chain.update = (values: Record<string, unknown>) => { update = values; mocks.adminUpdates.push(values); return chain }
      chain.eq = () => chain
      chain.is = () => chain
      chain.select = () => chain
      chain.maybeSingle = async () => mocks.claimResult
      chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve({ data: null, error: null, update }).then(resolve, reject)
      return chain
    },
  }),
}))

import { POST } from './route'

function userClient() {
  return {
    from: (table: string) => {
      const chain: any = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.gte = () => chain
      chain.lte = () => chain
      chain.maybeSingle = async () => ({
        data: table === 'calendar_event_invitations'
          ? { id: 'inv-1', sender_user_id: 'user-1', recipient_email: 'bob@example.com', event_title: 'Sync', status: 'negotiation_pending' }
          : { id: 'job-1', status: 'pending', reason: 'flexible_request', negotiation_id: null, payload: { duration_minutes: 30, timezone: 'UTC' }, ...mocks.job },
        error: null,
      })
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(
        table === 'user_events' && mocks.eventsError ? { data: null, error: mocks.eventsError } : { data: [], error: null },
      ).then(resolve)
      return chain
    },
  }
}

const call = () => POST(new Request('http://localhost/api/calendar-invitations/inv-1/coordinate', { method: 'POST' }), {
  params: Promise.resolve({ id: 'inv-1' }),
})

describe('POST /api/calendar-invitations/[id]/coordinate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.adminUpdates.length = 0
    mocks.claimResult = { data: { id: 'job-1' }, error: null }
    mocks.job = {}
    mocks.eventsError = null
    mocks.authenticateRequest.mockResolvedValue({ supabase: userClient(), user: { id: 'user-1' } })
    mocks.startOutbound.mockResolvedValue({ negotiationId: 'neg-1' })
  })

  it('INV-COORD-01: claims the job before contacting the invitee agent, then records the negotiation', async () => {
    const response = await call()
    expect(response.status).toBe(200)
    expect(mocks.adminUpdates[0]).toMatchObject({ status: 'claimed' })
    expect(mocks.startOutbound).toHaveBeenCalledOnce()
    expect(mocks.adminUpdates.at(-1)).toMatchObject({ status: 'negotiating', negotiation_id: 'neg-1' })
  })

  it('INV-COORD-02: a concurrent second request that loses the claim sends nothing', async () => {
    mocks.claimResult = { data: null, error: null }
    const response = await call()
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('NEGOTIATION_ALREADY_STARTED')
    expect(mocks.startOutbound).not.toHaveBeenCalled()
  })

  it('INV-COORD-03: a send that failed part-way is marked failed, not released, so a retry cannot send a second proposal', async () => {
    mocks.startOutbound.mockRejectedValue(new Error('candidate insert failed after send'))
    const response = await call()
    expect(response.status).toBe(502)
    expect(mocks.adminUpdates.at(-1)).toMatchObject({ status: 'failed' })
    expect((await response.json()).error).not.toContain('candidate insert')
  })

  it('INV-COORD-04: an inactive agent pair (nothing sent) releases the claim for retry', async () => {
    mocks.startOutbound.mockResolvedValue(null)
    const response = await call()
    expect(response.status).toBe(409)
    expect(mocks.adminUpdates.at(-1)).toMatchObject({ status: 'pending', claimed_at: null })
  })

  it('INV-COORD-05: an unreadable calendar is not free time — 503 before anything is claimed or sent', async () => {
    mocks.eventsError = { message: 'db down' }
    const response = await call()
    expect(response.status).toBe(503)
    expect(mocks.adminUpdates).toHaveLength(0)
    expect(mocks.startOutbound).not.toHaveBeenCalled()
  })

  it('INV-COORD-06: a fixed invitation searches the next two weeks, not its own (occupied) slot', async () => {
    mocks.job = { reason: 'fixed_conflict', payload: { duration_minutes: 30, timezone: 'UTC', timeframe_start: '2026-11-20T15:00:00Z', timeframe_end: '2026-11-20T15:30:00Z' } }
    await call()
    const { timeframe, now } = (buildCounterProposal.mock.calls.at(-1) as unknown as any[])[0]
    expect(Date.parse(timeframe.end) - Date.parse(timeframe.start)).toBe(14 * 86_400_000)
    expect(timeframe.start).toBe(now.toISOString())
  })

  it('INV-COORD-07: a flexible invitation keeps its own window, even a narrow one', async () => {
    const start = new Date(Date.now() + 86_400_000)
    const end = new Date(start.getTime() + 45 * 60_000)
    mocks.job = { reason: 'flexible_request', payload: { duration_minutes: 30, timezone: 'UTC', timeframe_start: start.toISOString(), timeframe_end: end.toISOString() } }
    await call()
    const { timeframe } = (buildCounterProposal.mock.calls.at(-1) as unknown as any[])[0]
    expect(timeframe).toEqual({ start: start.toISOString(), end: end.toISOString() })
  })
})
