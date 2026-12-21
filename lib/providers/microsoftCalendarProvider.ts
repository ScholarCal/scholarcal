import type { SupabaseClient } from '@supabase/supabase-js'
import {
  getMicrosoftConnection,
  ensureFreshToken as ensureFreshMicrosoftToken,
  listEvents,
} from '@/lib/integrations/microsoft'
import type { NormalizedEvent } from '@/lib/integrations/types'
import type { CalendarProvider } from './types'

/** Read access to the user's primary Microsoft 365 calendar. */
export class MicrosoftCalendarProvider implements CalendarProvider {
  readonly id = 'microsoft' as const

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly userId: string,
  ) {}

  async listEvents(range: { start: Date; end: Date }): Promise<NormalizedEvent[]> {
    const connection = await getMicrosoftConnection(this.supabase as never, this.userId)
    if (!connection) return []

    try {
      const fresh = await ensureFreshMicrosoftToken(this.supabase as never, connection)
      const result = await listEvents(fresh, [{ externalId: 'primary', isPrimary: true }], range, {})
      return result.events ?? []
    } catch {
      return []
    }
  }
}
