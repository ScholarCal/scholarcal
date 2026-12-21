import { describe, expect, it } from 'vitest'

import { conferenceLabel, conferenceRequestFields, safeConferenceLink } from './conferencing'

describe('conferenceLabel', () => {
  it('names each provider for the folded summary row', () => {
    expect(conferenceLabel('google_meet')).toBe('Google Meet')
    expect(conferenceLabel('teams')).toBe('Microsoft Teams')
    expect(conferenceLabel('zoom')).toBe('Zoom')
  })

  it('has nothing to say when no meeting was asked for', () => {
    // The row then reads "None", which the component supplies — a label here
    // would put the word in two places and let them drift apart.
    expect(conferenceLabel('none')).toBeNull()
  })
})

describe('mobile event conferencing', () => {
  it('maps Google Meet to the Google event destination', () => {
    expect(conferenceRequestFields('google_meet')).toEqual({
      addMeet: true,
      target_providers: ['google'],
    })
  })

  it('maps Microsoft Teams to the Microsoft event destination', () => {
    expect(conferenceRequestFields('teams')).toEqual({
      addTeams: true,
      target_providers: ['microsoft'],
    })
  })

  it('does not request conferencing when no provider is selected', () => {
    expect(conferenceRequestFields('none')).toEqual({})
  })

  it('allows absolute web meeting links', () => {
    expect(safeConferenceLink(' https://meet.google.com/abc-defg-hij ')).toBe('https://meet.google.com/abc-defg-hij')
    expect(safeConferenceLink('http://localhost:3000/meeting')).toBe('http://localhost:3000/meeting')
  })

  it('rejects unsafe or malformed meeting links', () => {
    expect(safeConferenceLink('javascript:alert(1)')).toBeNull()
    expect(safeConferenceLink('data:text/html,meeting')).toBeNull()
    expect(safeConferenceLink('/relative/meeting')).toBeNull()
    expect(safeConferenceLink('not a url')).toBeNull()
  })
})

it('offers connected accounts on create and edit and preserves Join', async () => {
  const { readFileSync } = await import('node:fs')
  const editor = readFileSync('mobile/src/components/EventEditor.tsx', 'utf8')
  expect(editor).toContain('personal ? conferenceRequestFields(conference)')
  expect(editor).toContain('active.includes(provider)')
  expect(editor).toContain('/api/integrations/zoom/oauth/start')
  expect(editor).toContain('/api/integrations/oauth/native/start')
  expect(editor).toContain('Join meeting')
  expect(editor).toContain('owned_user_event_id')
  expect(editor).toContain('/auth/signin?returnTo=')
})
