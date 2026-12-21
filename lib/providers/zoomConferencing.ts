import { ensureFreshZoomToken } from '@/lib/integrations/zoom'
import { failedConferencing, type ConferencingInput, type ConferencingOutcome, type ConferencingProvider } from './types'

/**
 * Creating a Zoom meeting for a ScholarCal event.
 *
 * This replaces `ZoomStubProvider`, which returned "Zoom not yet integrated" for
 * every call. Everything around it was already finished: OAuth start, callback
 * and deauthorization routes, encrypted token storage, and refresh in
 * `ensureFreshZoomToken`. A user could connect Zoom, see it connected in
 * Settings, and still never get a link — the Zoom option was disabled in the web
 * editor and the mobile one with "in progress" next to it.
 *
 * Only the meeting call was missing, and because conferencing is resolved
 * through `ProviderRegistry`, filling it in lights Zoom up everywhere at once —
 * the event editor, the mobile editor, and the assistant — with no call site
 * changing.
 *
 * The contract in lib/providers/types.ts is that capability methods never throw
 * for expected failures. A disconnected account, an expired refresh token, or a
 * Zoom outage must not fail the event commit: the event is the thing the user
 * asked for, the link is a side effect, and losing the event because Zoom is
 * down would be the worse outcome.
 */

const ZOOM_API_BASE = 'https://api.zoom.us/v2'

/** Zoom rejects a request whose duration is absent or non-positive. */
function durationMinutes(startIso: string, endIso: string): number {
  const start = Date.parse(startIso)
  const end = Date.parse(endIso)
  if (Number.isNaN(start) || Number.isNaN(end)) return 60
  return Math.max(1, Math.round((end - start) / 60_000))
}

/**
 * Zoom truncates a topic past 200 characters and errors on an empty one, so a
 * long event title must not be the reason a meeting fails to create.
 */
function topicFor(title: string): string {
  const trimmed = title.trim()
  if (!trimmed) return 'ScholarCal Meeting'
  return trimmed.length > 200 ? `${trimmed.slice(0, 197)}…` : trimmed
}

type ZoomMeetingResponse = {
  id?: number | string
  join_url?: string
  start_url?: string
  password?: string
  uuid?: string
}

export class ZoomConferencingProvider implements ConferencingProvider {
  readonly type = 'zoom' as const

  constructor(
    private readonly db: unknown,
    private readonly userId: string,
  ) {}

  async createMeeting(input: ConferencingInput): Promise<ConferencingOutcome> {
    let accessToken: string
    let zoomUserId: string
    try {
      const connection = await ensureFreshZoomToken(this.db as never, this.userId)
      accessToken = connection.accessToken
      zoomUserId = connection.zoomUserId
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return failedConferencing(
        message === 'ZOOM_NOT_CONNECTED'
          ? 'Zoom is not connected. Connect it in Settings to add Zoom links.'
          : 'Your Zoom connection needs to be reauthorized in Settings.',
        'zoom',
      )
    }

    try {
      const response = await fetch(`${ZOOM_API_BASE}/users/${encodeURIComponent(zoomUserId)}/meetings`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          // 2 is a scheduled meeting; type 1 (instant) ignores start_time.
          type: 2,
          topic: topicFor(input.title),
          start_time: new Date(input.start_time).toISOString(),
          duration: durationMinutes(input.start_time, input.end_time),
          timezone: 'UTC',
          ...(input.description ? { agenda: input.description.slice(0, 2000) } : {}),
          settings: {
            join_before_host: true,
            waiting_room: false,
            approval_type: 2,
          },
        }),
      })

      if (!response.ok) {
        const body = await response.text().catch(() => '')
        return failedConferencing(
          `Zoom could not create the meeting (${response.status}).${body ? ` ${body.slice(0, 200)}` : ''}`,
          'zoom',
        )
      }

      const meeting = (await response.json()) as ZoomMeetingResponse
      if (!meeting.join_url) {
        return failedConferencing('Zoom created the meeting but returned no join link.', 'zoom')
      }

      return {
        conferencing: {
          type: 'zoom',
          conferenceLink: meeting.join_url,
          conferenceId: meeting.id != null ? String(meeting.id) : null,
          // The host link starts the meeting and must never reach an attendee.
          conferenceHostLink: meeting.start_url ?? null,
          conferenceMetadata: {
            ...(meeting.uuid ? { uuid: meeting.uuid } : {}),
            ...(meeting.password ? { password: meeting.password } : {}),
          },
          status: 'success',
          error: null,
        },
        // Zoom is not a calendar: no provider-side calendar event is created,
        // so there is no external event to mirror.
        externalEventId: null,
      }
    } catch (error) {
      return failedConferencing(
        `Could not reach Zoom: ${error instanceof Error ? error.message : String(error)}`,
        'zoom',
      )
    }
  }
}
