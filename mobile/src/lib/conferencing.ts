export type ConferenceChoice = 'none' | 'google_meet' | 'teams' | 'zoom'

export type ConferenceRequestFields = {
  addMeet?: true
  addTeams?: true
  addZoom?: true
  target_providers?: Array<'google' | 'microsoft'>
}

export function conferenceRequestFields(choice: ConferenceChoice): ConferenceRequestFields {
  if (choice === 'google_meet') {
    return { addMeet: true, target_providers: ['google'] }
  }
  if (choice === 'teams') {
    return { addTeams: true, target_providers: ['microsoft'] }
  }
  if (choice === 'zoom') {
    // No target_providers: Zoom creates the meeting on the Zoom account itself
    // rather than through a connected calendar, so there is no calendar to
    // mirror it onto. Meet and Teams both need one.
    return { addZoom: true }
  }
  return {}
}

/**
 * What to call a choice in the collapsed summary row.
 *
 * The picker is folded away by default on a phone — three buttons and a
 * paragraph of explanation were most of the new-event sheet's height, for a
 * field most events never set. Folded, it still has to say what was chosen.
 */
export function conferenceLabel(choice: ConferenceChoice): string | null {
  if (choice === 'google_meet') return 'Google Meet'
  if (choice === 'teams') return 'Microsoft Teams'
  if (choice === 'zoom') return 'Zoom'
  return null
}

export function safeConferenceLink(value: string | null | undefined): string | null {
  const candidate = value?.trim()
  if (!candidate) return null

  try {
    const parsed = new URL(candidate)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? candidate : null
  } catch {
    return null
  }
}
