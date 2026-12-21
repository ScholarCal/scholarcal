import { beforeEach, describe, expect, it, vi } from 'vitest'

const providerMocks = vi.hoisted(() => ({
  getGoogleConnection: vi.fn(),
  ensureFreshGoogleToken: vi.fn(),
  queryGoogleAvailability: vi.fn(),
  getMicrosoftConnection: vi.fn(),
  ensureFreshMicrosoftToken: vi.fn(),
  queryMicrosoftFreeBusy: vi.fn(),
  getCalDavConnection: vi.fn(),
  ensureFreshCalDavToken: vi.fn(),
  queryCalDavFreeBusy: vi.fn(),
  getCalendlyConnection: vi.fn(),
  ensureFreshCalendlyToken: vi.fn(),
  queryCalendlyFreeBusy: vi.fn(),
}))

const agentAccess = vi.hoisted(() => ({ resolve: vi.fn() }))
vi.mock('@/lib/integrations/googleMcp/access', () => ({
  resolveGoogleAgentAccess: (...args: unknown[]) => agentAccess.resolve(...args),
}))

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: providerMocks.getGoogleConnection,
  ensureFreshToken: providerMocks.ensureFreshGoogleToken,
  queryGoogleAvailability: providerMocks.queryGoogleAvailability,
}))
vi.mock('@/lib/integrations/microsoft', () => ({
  getMicrosoftConnection: providerMocks.getMicrosoftConnection,
  ensureFreshToken: providerMocks.ensureFreshMicrosoftToken,
  queryMicrosoftFreeBusy: providerMocks.queryMicrosoftFreeBusy,
}))
vi.mock('@/lib/integrations/caldav', () => ({
  getCalDavConnection: providerMocks.getCalDavConnection,
  ensureFreshToken: providerMocks.ensureFreshCalDavToken,
  queryCalDavFreeBusy: providerMocks.queryCalDavFreeBusy,
}))
vi.mock('@/lib/integrations/calendly', () => ({
  getCalendlyConnection: providerMocks.getCalendlyConnection,
  ensureFreshToken: providerMocks.ensureFreshCalendlyToken,
  queryCalendlyFreeBusy: providerMocks.queryCalendlyFreeBusy,
}))

import { checkLiveAvailability, overlapsRequestedWindow } from './liveAvailability'

const requested = {
  start: new Date('2026-08-03T14:00:00Z'),
  end: new Date('2026-08-03T15:00:00Z'),
}

function makeSupabase(
  rows: unknown[],
  error: unknown = null,
  retirementUpdates: Array<Record<string, unknown>> = [],
) {
  let equalityCount = 0
  const retirementChain: any = {
    eq: vi.fn(() => retirementChain),
    in: vi.fn(async () => ({ error: null })),
  }
  const chain: any = {
    select: vi.fn(() => chain),
    update: vi.fn((payload: Record<string, unknown>) => {
      retirementUpdates.push(payload)
      return retirementChain
    }),
    eq: vi.fn(() => {
      equalityCount += 1
      return equalityCount === 3 ? Promise.resolve({ data: rows, error }) : chain
    }),
  }
  return { from: vi.fn(() => chain) } as any
}

beforeEach(() => {
  vi.clearAllMocks()
  agentAccess.resolve.mockResolvedValue({ via: 'rest' })
  providerMocks.getGoogleConnection.mockResolvedValue({ id: 'google-connection' })
  providerMocks.ensureFreshGoogleToken.mockImplementation(async (_supabase, connection) => connection)
  providerMocks.queryGoogleAvailability.mockResolvedValue({ busy: [], retiredCalendarIds: [] })
  providerMocks.getMicrosoftConnection.mockResolvedValue({ id: 'microsoft-connection' })
  providerMocks.ensureFreshMicrosoftToken.mockImplementation(async (_supabase, connection) => connection)
  providerMocks.queryMicrosoftFreeBusy.mockResolvedValue([])
  providerMocks.getCalDavConnection.mockResolvedValue({ id: 'caldav-connection' })
  providerMocks.ensureFreshCalDavToken.mockImplementation(async (_supabase, connection) => connection)
  providerMocks.queryCalDavFreeBusy.mockResolvedValue([])
  providerMocks.getCalendlyConnection.mockResolvedValue(null)
  providerMocks.ensureFreshCalendlyToken.mockImplementation(async (_supabase, connection) => connection)
  providerMocks.queryCalendlyFreeBusy.mockResolvedValue([])
})

describe('live availability overlap semantics', () => {
  it('treats intersecting and enveloping intervals as conflicts', () => {
    expect(overlapsRequestedWindow({ start: '2026-08-03T14:30:00Z', end: '2026-08-03T15:30:00Z' }, requested)).toBe(true)
    expect(overlapsRequestedWindow({ start: '2026-08-03T00:00:00Z', end: '2026-08-04T00:00:00Z' }, requested)).toBe(true)
  })

  it('allows adjacent intervals with end-exclusive semantics', () => {
    expect(overlapsRequestedWindow({ start: '2026-08-03T13:00:00Z', end: '2026-08-03T14:00:00Z' }, requested)).toBe(false)
    expect(overlapsRequestedWindow({ start: '2026-08-03T15:00:00Z', end: '2026-08-03T16:00:00Z' }, requested)).toBe(false)
  })
})

describe('live availability provider isolation', () => {
  it('marks Google verified after its adapter resolves every selected calendar', async () => {
    const supabase = makeSupabase([
      {
        connection_id: 'google-connection',
        external_id: 'primary',
        is_primary: true,
        calendar_integrations: { provider: 'google', status: 'active' },
      },
      {
        connection_id: 'google-connection',
        external_id: 'imported',
        is_primary: false,
        calendar_integrations: { provider: 'google', status: 'active' },
      },
    ])
    providerMocks.queryGoogleAvailability.mockResolvedValue({
      busy: [
        { calendarId: 'imported', start: '2026-08-03T14:30:00Z', end: '2026-08-03T15:30:00Z' },
      ],
      retiredCalendarIds: [],
    })

    const result = await checkLiveAvailability(supabase, 'user-1', requested)

    expect(providerMocks.queryGoogleAvailability).toHaveBeenCalledWith(
      expect.anything(),
      ['primary', 'imported'],
      requested,
    )
    expect(result.providers).toEqual([
      expect.objectContaining({ provider: 'google', state: 'verified', checked_calendar_count: 2, error: null }),
    ])
    expect(result.verified).toBe(true)
    expect(result.available).toBe(false)
    expect(result.conflicts).toEqual([
      {
        provider: 'google',
        calendar_id: 'imported',
        start: '2026-08-03T14:30:00Z',
        end: '2026-08-03T15:30:00Z',
      },
    ])
  })

  it('keeps sibling providers verified but fails closed when Google remains unresolved', async () => {
    const supabase = makeSupabase([
      {
        connection_id: 'google-connection',
        external_id: 'imported',
        calendar_integrations: { provider: 'google', status: 'active' },
      },
      {
        connection_id: 'microsoft-connection',
        external_id: 'outlook-primary',
        is_primary: true,
        calendar_integrations: { provider: 'microsoft', status: 'active' },
      },
    ])
    providerMocks.queryGoogleAvailability.mockRejectedValue(
      new Error('GOOGLE_AVAILABILITY_CALENDARS_UNVERIFIED:1'),
    )

    const result = await checkLiveAvailability(supabase, 'user-1', requested)

    expect(result.verified).toBe(false)
    expect(result.available).toBe(false)
    expect(result.providers).toEqual([
      expect.objectContaining({
        provider: 'google',
        state: 'failed',
        error: 'GOOGLE_AVAILABILITY_CALENDARS_UNVERIFIED:1',
      }),
      expect.objectContaining({ provider: 'microsoft', state: 'verified', error: null }),
    ])
  })

  it('turns off a Google calendar that the live adapter confirms is retired', async () => {
    const retirementUpdates: Array<Record<string, unknown>> = []
    const supabase = makeSupabase([
      {
        connection_id: 'google-connection',
        external_id: 'retired-import',
        calendar_integrations: { provider: 'google', status: 'active' },
      },
    ], null, retirementUpdates)
    providerMocks.queryGoogleAvailability.mockResolvedValue({
      busy: [],
      retiredCalendarIds: ['retired-import'],
    })

    const result = await checkLiveAvailability(supabase, 'user-1', requested)

    expect(result.verified).toBe(true)
    expect(result.available).toBe(true)
    expect(retirementUpdates).toEqual([
      expect.objectContaining({
        sync_enabled: false,
        is_write_default: false,
        use_for_availability: false,
      }),
    ])
  })

  it('includes a connected Calendly booking in live conflicts without exposing its title', async () => {
    const supabase = makeSupabase([])
    providerMocks.getCalendlyConnection.mockResolvedValue({
      id: 'calendly-connection',
      accessToken: 'secret',
      refreshToken: 'refresh',
      tokenExpiresAt: '2026-08-03T20:00:00.000Z',
      userUri: 'https://api.calendly.com/users/U1',
    })
    providerMocks.queryCalendlyFreeBusy.mockResolvedValue([{
      calendarId: 'calendly',
      start: '2026-08-03T14:30:00.000Z',
      end: '2026-08-03T15:30:00.000Z',
      kind: 'calendly',
      title: 'Private customer name',
    }])

    const result = await checkLiveAvailability(supabase, 'user-1', requested)

    expect(result.verified).toBe(true)
    expect(result.available).toBe(false)
    expect(result.providers).toEqual([
      expect.objectContaining({
        provider: 'calendly',
        state: 'verified',
        checked_calendar_count: 1,
      }),
    ])
    expect(result.conflicts).toEqual([{
      provider: 'calendly',
      calendar_id: 'calendly',
      start: '2026-08-03T14:30:00.000Z',
      end: '2026-08-03T15:30:00.000Z',
      kind: 'calendly',
    }])
    expect(JSON.stringify(result)).not.toContain('Private customer name')
  })

  it('fails closed when the Calendly connection lookup itself fails', async () => {
    const supabase = makeSupabase([])
    providerMocks.getCalendlyConnection.mockRejectedValue(new Error('database unavailable'))

    const result = await checkLiveAvailability(supabase, 'user-1', requested)

    expect(result.verified).toBe(false)
    expect(result.available).toBe(false)
    expect(result.providers).toEqual([
      expect.objectContaining({
        provider: 'calendly',
        state: 'failed',
        error: 'database unavailable',
      }),
    ])
    expect(providerMocks.queryCalendlyFreeBusy).not.toHaveBeenCalled()
  })
})

describe('live availability through Google Calendar MCP (SEC-015)', () => {
  const googleRow = {
    connection_id: 'google-connection',
    external_id: 'primary',
    is_primary: true,
    calendar_integrations: { provider: 'google', status: 'active' },
  }

  it('reads busy time through MCP for an agent check and skips the REST free/busy call', async () => {
    const busyWindows = vi.fn(async () => [{ calendarId: 'primary', start: '2026-08-03T14:30:00.000Z', end: '2026-08-03T15:30:00.000Z' }])
    agentAccess.resolve.mockResolvedValue({ via: 'mcp', feature: 'ask_scholarcal', calendar: { busyWindows }, gmail: {}, scopes: [] })

    const result = await checkLiveAvailability(makeSupabase([googleRow]), 'user-1', requested)

    expect(busyWindows).toHaveBeenCalledWith(['primary'], requested)
    expect(providerMocks.queryGoogleAvailability).not.toHaveBeenCalled()
    expect(result.available).toBe(false)
    expect(result.providers).toEqual([expect.objectContaining({ provider: 'google', state: 'verified' })])
  })

  it('fails the check closed when the MCP read fails', async () => {
    agentAccess.resolve.mockResolvedValue({
      via: 'mcp', feature: 'ask_scholarcal', gmail: {}, scopes: [],
      calendar: { busyWindows: vi.fn(async () => { throw new Error('GOOGLE_MCP_TOO_MANY_EVENTS') }) },
    })
    const result = await checkLiveAvailability(makeSupabase([googleRow]), 'user-1', requested)
    expect(result.verified).toBe(false)
    expect(result.providers).toEqual([expect.objectContaining({ provider: 'google', state: 'failed' })])
  })
})
