import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { discoverCalDavCalendars, ensureFreshToken, getCalDavConnection, listEvents } from '@/lib/integrations/caldav'
import type { NormalizedEvent } from '@/lib/integrations/types'
import type { CalendarProvider } from './types'

/** Read access to the user's CalDAV calendars (Apple/iCloud and other servers). */
export class CalDavCalendarProvider implements CalendarProvider {
  readonly id = 'caldav' as const

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly userId: string,
  ) {}

  async listEvents(range: { start: Date; end: Date }): Promise<NormalizedEvent[]> {
    const connection = await getCalDavConnection(this.supabase as never, this.userId)
    if (!connection) return []

    try {
      const fresh = await ensureFreshToken(this.supabase as never, connection)
      const { calendars } = await discoverCalDavCalendars(fresh)
      const calendarUrls = calendars.map((calendar) => calendar.externalId)
      if (calendarUrls.length === 0) return []
      return await listEvents(fresh, calendarUrls, range)
    } catch {
      return []
    }
  }
}
