import type { SupabaseClient } from '@supabase/supabase-js'
import {
  getGoogleConnection,
  ensureFreshToken,
  writeEventToGoogle,
  pollMeetStatus,
} from '@/lib/integrations/google'
import type { ConferencingInput, ConferencingOutcome, ConferencingProvider } from './types'
import { failedConferencing } from './types'
import { withGoogleAuthRetry } from '@/lib/integrations/googleAuthRetry'

const MEET_POLL_ATTEMPTS = 3
const MEET_POLL_DELAY_MS = 800

/** Google Meet conferencing over the user's connected Google Calendar. */
export class GoogleMeetProvider implements ConferencingProvider {
  readonly type = 'meet' as const

  constructor(
    private readonly supabase: SupabaseClient,
    private readonly userId: string,
  ) {}

  async createMeeting(input: ConferencingInput): Promise<ConferencingOutcome> {
    const calendarId = input.calendarId ?? 'primary'

    const connection = await getGoogleConnection(this.supabase as never, this.userId)
    if (!connection) {
      return failedConferencing('Google Calendar not connected')
    }

    let freshConnection
    try {
      freshConnection = await ensureFreshToken(this.supabase as never, connection)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unable to refresh Google token'
      return failedConferencing(message)
    }

    try {
      const writeResult = await withGoogleAuthRetry(this.supabase as never, freshConnection, fresh => writeEventToGoogle(fresh, calendarId, {
        title: input.title,
        startTime: input.start_time,
        endTime: input.end_time,
        description: input.description,
        location: input.location,
        addMeet: true,
      }))

      let conferencing = writeResult.conferencing
      if (conferencing.status === 'pending') {
        conferencing = await withGoogleAuthRetry(this.supabase as never, freshConnection, fresh => pollMeetStatus(
          fresh,
          calendarId,
          writeResult.googleEventId,
          MEET_POLL_ATTEMPTS,
          MEET_POLL_DELAY_MS,
        ))
      }

      return { conferencing, externalEventId: writeResult.googleEventId }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Google Meet request failed'
      return failedConferencing(message)
    }
  }
}
