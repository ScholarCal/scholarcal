import type { SupabaseClient } from '@supabase/supabase-js'
import {
  getMicrosoftConnection,
  ensureFreshToken as ensureFreshMicrosoftToken,
  writeEventToMicrosoft,
} from '@/lib/integrations/microsoft'
import type { ConferencingInput, ConferencingOutcome, ConferencingProvider } from './types'
import { failedConferencing } from './types'

/** Microsoft Teams conferencing over the user's connected Microsoft 365 account. */
export class TeamsProvider implements ConferencingProvider {
  readonly type = 'teams' as const

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly userId: string,
  ) {}

  async createMeeting(input: ConferencingInput): Promise<ConferencingOutcome> {
    const connection = await getMicrosoftConnection(this.supabase as never, this.userId)
    if (!connection) {
      return failedConferencing('Microsoft 365 not connected')
    }

    let freshConnection
    try {
      freshConnection = await ensureFreshMicrosoftToken(this.supabase as never, connection)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to refresh Microsoft token'
      return failedConferencing(message)
    }

    try {
      const writeResult = await writeEventToMicrosoft(freshConnection, input.calendarId ?? 'primary', {
        title: input.title,
        startTime: input.start_time,
        endTime: input.end_time,
        description: input.description,
        location: input.location,
        addTeams: true,
      })

      return { conferencing: writeResult.conferencing, externalEventId: writeResult.microsoftEventId }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Teams meeting request failed'
      return failedConferencing(message)
    }
  }
}
