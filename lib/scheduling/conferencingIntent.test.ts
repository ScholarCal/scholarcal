import { describe, expect, it } from 'vitest'
import { applyMeetingLinkFlags, requestedConferencingType } from './conferencingIntent'

describe('conferencing intent normalization', () => {
  it.each([
    ['google_meet', { addMeet: true, addZoom: false, addTeams: false }, 'meet'],
    ['teams', { addMeet: false, addZoom: false, addTeams: true }, 'teams'],
    ['zoom', { addMeet: false, addZoom: true, addTeams: false }, 'zoom'],
  ] as const)('maps %s to exactly one internal provider', (meetingLink, expected, type) => {
    const normalized = applyMeetingLinkFlags({
      addMeet: true,
      addZoom: true,
      addTeams: true,
      event: { meeting_link: meetingLink },
    })

    expect(normalized).toMatchObject(expected)
    expect(requestedConferencingType(normalized)).toBe(type)
  })

  it('preserves explicit internal flags when meeting_link is absent', () => {
    const intent = { addTeams: true, event: {} }
    expect(applyMeetingLinkFlags(intent)).toBe(intent)
    expect(requestedConferencingType(intent)).toBe('teams')
  })
})
