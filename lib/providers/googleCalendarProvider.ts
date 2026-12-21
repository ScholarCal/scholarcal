import type { SupabaseClient } from '@supabase/supabase-js'
import { getGoogleConnection, ensureFreshToken, listEvents } from '@/lib/integrations/google'
import type { NormalizedEvent } from '@/lib/integrations/types'
import type { CalendarProvider } from './types'

/** Read access to the user's primary Google Calendar. */
export class GoogleCalendarProvider implements CalendarProvider {
  readonly id = 'google' as const

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly userId: string,
  ) {}

  async listEvents(range: { start: Date; end: Date }): Promise<NormalizedEvent[]> {
    const connection = await getGoogleConnection(this.supabase as never, this.userId)
    if (!connection) return []

    try {
      const fresh = await ensureFreshToken(this.supabase as never, connection)
      const result = await listEvents(fresh, ['primary'], range, {})
      return result.events ?? []
    } catch {
      return []
    }
  }
}
