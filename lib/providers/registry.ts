/**
 * Per-user provider registry.
 *
 * One registry instance per (supabase client, user) pair encapsulates which
 * providers that user can reach. Providers are constructed lazily and cached.
 * Unknown capabilities resolve to null — callers decide how to degrade.
 *
 * MCP-backed providers (remote Gmail / Google Calendar MCP servers) register
 * through the same interfaces, so callers never know whether a capability is
 * served by a native integration or an MCP connection.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  CalendarProvider,
  ConferencingProvider,
  ConferencingType,
  MailProvider,
} from './types'
import { GoogleMeetProvider } from './googleMeetProvider'
import { TeamsProvider } from './teamsProvider'
import { GoogleCalendarProvider } from './googleCalendarProvider'
import { MicrosoftCalendarProvider } from './microsoftCalendarProvider'
import { CalDavCalendarProvider } from './caldavCalendarProvider'
import { buildMcpProviders } from './mcpConnectorProvider'
import { ZoomConferencingProvider } from './zoomConferencing'

/** Placeholder until Zoom is integrated — keeps commit flows deterministic. */
export class ProviderRegistry {
  private readonly conferencing = new Map<ConferencingType, ConferencingProvider>()
  private readonly calendars = new Map<string, CalendarProvider>()
  private readonly mail = new Map<string, MailProvider>()

  private constructor(
    private readonly supabase: SupabaseClient,
    readonly userId: string,
  ) {}

  static forUser(supabase: SupabaseClient, userId: string): ProviderRegistry {
    return new ProviderRegistry(supabase, userId)
  }

  getConferencing(type: ConferencingType | null | undefined): ConferencingProvider | null {
    if (!type) return null
    const cached = this.conferencing.get(type)
    if (cached) return cached

    let provider: ConferencingProvider | null = null
    if (type === 'meet') provider = new GoogleMeetProvider(this.supabase, this.userId)
    else if (type === 'teams') provider = new TeamsProvider(this.supabase, this.userId)
    else if (type === 'zoom') provider = new ZoomConferencingProvider(this.supabase, this.userId)

    if (provider) this.conferencing.set(type, provider)
    return provider
  }

  getCalendar(id: string): CalendarProvider | null {
    const cached = this.calendars.get(id)
    if (cached) return cached

    let provider: CalendarProvider | null = null
    if (id === 'google') provider = new GoogleCalendarProvider(this.supabase, this.userId)
    else if (id === 'microsoft') provider = new MicrosoftCalendarProvider(this.supabase, this.userId)
    else if (id === 'caldav') provider = new CalDavCalendarProvider(this.supabase, this.userId)

    if (provider) this.calendars.set(id, provider)
    return provider
  }

  getMail(id: string): MailProvider | null {
    return this.mail.get(id) ?? null
  }

  /** Registration hook for dynamically-backed providers (e.g. MCP connections). */
  registerMail(provider: MailProvider): void {
    this.mail.set(provider.id, provider)
  }

  registerCalendar(provider: CalendarProvider): void {
    this.calendars.set(provider.id, provider)
  }

  /**
   * Hydrate providers from the user's active MCP connections. Each connection
   * registers under `mcp:<connection-id>` and only for the capabilities its
   * preset declares — a Gmail connection can never surface as a calendar.
   */
  async registerMcpConnections(): Promise<void> {
    const [{ listMcpConnections }, { createMcpClientFromConnection }, { getMcpPreset }] =
      await Promise.all([
        import('@/lib/mcp/connections'),
        import('@/lib/mcp/client'),
        import('@/lib/mcp/presets'),
      ])

    const connections = await listMcpConnections(this.supabase, this.userId)
    for (const connection of connections) {
      if (connection.status !== 'active' || !connection.preset_id) continue
      const preset = getMcpPreset(connection.preset_id)
      if (!preset) continue

      let bearerToken: string | undefined
      if (connection.auth_type === 'bearer') {
        const [{ getMcpBearerToken }, { createAdminClient }] = await Promise.all([
          import('@/lib/mcp/secrets'),
          import('@/lib/supabase/admin'),
        ])
        bearerToken = await getMcpBearerToken(createAdminClient(), this.userId, connection.id)
        if (!bearerToken) continue
      }
      const client = createMcpClientFromConnection(connection, { bearerToken })
      const providers = buildMcpProviders(`mcp:${connection.id}`, client, preset)
      if (providers.calendar) this.registerCalendar(providers.calendar)
      if (providers.mail) this.registerMail(providers.mail)
    }
  }
}
