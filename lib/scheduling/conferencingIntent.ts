type ConferencingIntent = {
  addMeet?: boolean
  addZoom?: boolean
  addTeams?: boolean
  event?: {
    meeting_link?: 'google_meet' | 'zoom' | 'teams' | null
  }
}

/**
 * Keep the documented event-level meeting_link field and the internal provider
 * flags in sync. The event field is authoritative when it is present so a
 * confirmation replay cannot silently switch providers or lose conferencing.
 */
export function applyMeetingLinkFlags<T>(intent: T): T {
  if (!intent || typeof intent !== 'object') return intent
  const candidate = intent as T & ConferencingIntent
  const meetingLink = candidate.event?.meeting_link
  if (!meetingLink) return intent

  return {
    ...candidate,
    addMeet: meetingLink === 'google_meet',
    addZoom: meetingLink === 'zoom',
    addTeams: meetingLink === 'teams',
  } as T
}

export function requestedConferencingType(
  intent: unknown,
): 'meet' | 'zoom' | 'teams' | null {
  if (!intent || typeof intent !== 'object') return null
  const normalized = applyMeetingLinkFlags(intent) as ConferencingIntent
  if (normalized.addMeet) return 'meet'
  if (normalized.addTeams) return 'teams'
  if (normalized.addZoom) return 'zoom'
  return null
}
