import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/integrations/google', () => ({
  getGoogleConnection: vi.fn(),
  ensureFreshToken: vi.fn(),
  writeEventToGoogle: vi.fn(),
  pollMeetStatus: vi.fn(),
  listEvents: vi.fn(),
}))
vi.mock('@/lib/integrations/microsoft', () => ({
  getMicrosoftConnection: vi.fn(),
  ensureFreshToken: vi.fn(),
  writeEventToMicrosoft: vi.fn(),
  listEvents: vi.fn(),
}))
vi.mock('@/lib/integrations/caldav', () => ({
  getCalDavConnection: vi.fn(),
  ensureFreshToken: vi.fn(),
  listEvents: vi.fn(),
  discoverCalDavCalendars: vi.fn(),
}))

vi.mock('@/lib/mcp/connections', () => ({
  listMcpConnections: vi.fn(),
}))

import { ProviderRegistry } from './registry'

const supabase = { from: vi.fn() } as any

describe('ProviderRegistry', () => {
  it('TC-PR-01: resolves conferencing providers by type', () => {
    const registry = ProviderRegistry.forUser(supabase, 'user-1')

    expect(registry.getConferencing('meet')?.type).toBe('meet')
    expect(registry.getConferencing('teams')?.type).toBe('teams')
    expect(registry.getConferencing('zoom')?.type).toBe('zoom')
  })

  it('TC-PR-02: unknown capabilities resolve to null, not a throw', () => {
    const registry = ProviderRegistry.forUser(supabase, 'user-1')

    expect(registry.getConferencing(null)).toBeNull()
    expect(registry.getConferencing('webex' as never)).toBeNull()
    expect(registry.getCalendar('caldav')?.id).toBe('caldav')
    expect(registry.getMail('gmail')).toBeNull() // no mail providers registered yet
  })

  it('TC-PR-03: zoom resolves to the real provider and fails cleanly when disconnected', async () => {
    // This used to assert the stub's "Zoom not yet integrated". Zoom is now
    // implemented, so what matters is that the registry hands back the real
    // provider and that a user with no Zoom connection gets a failed result
    // rather than an exception — an event commit must survive a broken link.
    const registry = ProviderRegistry.forUser(supabase, 'user-1')

    const result = await registry.getConferencing('zoom')!.createMeeting({
      title: 'x',
      start_time: '2026-07-15T15:00:00.000Z',
      end_time: '2026-07-15T15:30:00.000Z',
    })

    expect(result.conferencing.type).toBe('zoom')
    expect(result.conferencing.status).toBe('failed')
    expect(result.conferencing.error).not.toBe('Zoom not yet integrated')
    expect(result.conferencing.error).toMatch(/Zoom/)
  })

  it('TC-PR-04: providers are cached per registry instance', () => {
    const registry = ProviderRegistry.forUser(supabase, 'user-1')

    expect(registry.getConferencing('meet')).toBe(registry.getConferencing('meet'))
  })

  it('TC-PR-05: registries are isolated per user', () => {
    const a = ProviderRegistry.forUser(supabase, 'user-a')
    const b = ProviderRegistry.forUser(supabase, 'user-b')

    expect(a.getConferencing('meet')).not.toBe(b.getConferencing('meet'))
    expect(a.userId).toBe('user-a')
    expect(b.userId).toBe('user-b')
  })

  it('TC-PR-06: calendar capability resolves google, microsoft, and caldav', () => {
    const registry = ProviderRegistry.forUser(supabase, 'user-1')

    expect(registry.getCalendar('google')?.id).toBe('google')
    expect(registry.getCalendar('microsoft')?.id).toBe('microsoft')
    expect(registry.getCalendar('caldav')?.id).toBe('caldav')
  })
})

describe('ProviderRegistry MCP hydration', () => {
  it('TC-PR-07: hydrates capability-scoped providers from active preset connections', async () => {
    const { listMcpConnections } = await import('@/lib/mcp/connections')
    vi.mocked(listMcpConnections).mockResolvedValue([
      {
        id: 'conn-cal',
        user_id: 'user-1',
        name: 'Calendar MCP',
        server_url: 'https://cal.example.com/mcp',
        transport: 'streamable_http',
        auth_type: 'none',
        allowed_tools: ['*'],
        status: 'active',
        last_connected_at: null,
        preset_id: 'google_calendar',
      },
      {
        id: 'conn-mail',
        user_id: 'user-1',
        name: 'Gmail MCP',
        server_url: 'https://mail.example.com/mcp',
        transport: 'streamable_http',
        auth_type: 'none',
        allowed_tools: ['*'],
        status: 'active',
        last_connected_at: null,
        preset_id: 'gmail',
      },
      {
        id: 'conn-off',
        user_id: 'user-1',
        name: 'Disabled',
        server_url: 'https://off.example.com/mcp',
        transport: 'streamable_http',
        auth_type: 'none',
        allowed_tools: ['*'],
        status: 'inactive',
        last_connected_at: null,
        preset_id: 'gmail',
      },
    ] as never)

    const registry = ProviderRegistry.forUser(supabase, 'user-1')
    await registry.registerMcpConnections()

    // calendar-capability connection is reachable as a calendar, never as mail
    expect(registry.getCalendar('mcp:conn-cal')).not.toBeNull()
    expect(registry.getMail('mcp:conn-cal')).toBeNull()
    // mail-capability connection is reachable as mail, never as a calendar
    expect(registry.getMail('mcp:conn-mail')).not.toBeNull()
    expect(registry.getCalendar('mcp:conn-mail')).toBeNull()
    // inactive connections are not hydrated at all
    expect(registry.getMail('mcp:conn-off')).toBeNull()
  })
})
