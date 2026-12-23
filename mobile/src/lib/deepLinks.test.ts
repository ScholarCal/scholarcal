import { describe, expect, it } from 'vitest'
import { ORGANIZATION_INVITE_NOTICE, deepLinkFromPushData, parseDeepLink } from './deepLinks'

describe('parseDeepLink', () => {
  it('routes universal event links to the calendar', () => {
    expect(parseDeepLink('https://scholarcal.com/events/event-123')).toEqual({ tab: 'calendar', entityId: 'event-123' })
  })

  it('routes native task links to tasks', () => {
    expect(parseDeepLink('scholarcal://tasks/task-123')).toEqual({ tab: 'tasks', entityId: 'task-123' })
  })

  it('routes universal and native note links to notes', () => {
    expect(parseDeepLink('https://scholarcal.com/notes/note-123')).toEqual({ tab: 'notes', entityId: 'note-123' })
    expect(parseDeepLink('scholarcal://notes/note-456')).toEqual({ tab: 'notes', entityId: 'note-456' })
    expect(parseDeepLink('https://scholarcal.com/notes?id=note-789')).toEqual({ tab: 'notes', entityId: 'note-789' })
  })

  it('TC-ORG-002-P01: routes an organization invitation push to Settings', () => {
    expect(parseDeepLink('scholarcal://settings/organizations')).toEqual({ tab: 'settings', notice: ORGANIZATION_INVITE_NOTICE })
    expect(deepLinkFromPushData({ kind: 'organization_invite', deep_link: 'scholarcal://settings/organizations', url: '/settings?tab=organizations' }))
      .toEqual({ tab: 'settings', notice: ORGANIZATION_INVITE_NOTICE })
  })

  it('routes an integration OAuth callback with a success notice', () => {
    expect(parseDeepLink('scholarcal://oauth/microsoft?status=connected')).toEqual({ tab: 'settings', notice: 'Integration connected.' })
  })

  it('routes contact request links to contacts', () => {
    expect(parseDeepLink('scholarcal://contacts/req-123')).toEqual({ tab: 'contacts', entityId: 'req-123' })
    expect(parseDeepLink('https://scholarcal.com/contacts/req-456')).toEqual({ tab: 'contacts', entityId: 'req-456' })
  })

  it('routes invitation links to the actionable assistant inbox', () => {
    expect(parseDeepLink('scholarcal://invitations/inv-123')).toEqual({ tab: 'assistant', entityId: 'inv-123' })
    expect(parseDeepLink('https://scholarcal.com/invitations/inv-456')).toEqual({ tab: 'assistant', entityId: 'inv-456' })
  })

  it('routes agent message links to contacts', () => {
    expect(parseDeepLink('scholarcal://agent/messages/msg-123')).toEqual({ tab: 'contacts', entityId: 'msg-123' })
  })

  it('rejects unrelated links', () => {
    expect(parseDeepLink('https://scholarcal.com/pricing')).toBeNull()
  })

  it('routes social push compatibility identifiers to contacts', () => {
    expect(deepLinkFromPushData({ request_id: 'req-1' })).toEqual({ tab: 'contacts', entityId: 'req-1' })
    expect(deepLinkFromPushData({ contact_request_id: 'req-2' })).toEqual({ tab: 'contacts', entityId: 'req-2' })
    expect(deepLinkFromPushData({ connection_id: 'connection-1' })).toEqual({ tab: 'contacts', entityId: 'connection-1' })
    expect(deepLinkFromPushData({ invitation_id: 'inv-1' })).toEqual({ tab: 'assistant', entityId: 'inv-1' })
    expect(deepLinkFromPushData({ agent_message_id: 'msg-1' })).toEqual({ tab: 'contacts', entityId: 'msg-1' })
  })

  it('prefers a valid explicit deep link and ignores malformed values', () => {
    expect(deepLinkFromPushData({
      deep_link: 'scholarcal://invitations/inv-2',
      request_id: 'req-ignored',
    })).toEqual({ tab: 'assistant', entityId: 'inv-2' })
    expect(deepLinkFromPushData({
      url: '/calendar',
      deep_link: 'scholarcal://agent/messages/msg-2',
    })).toEqual({ tab: 'contacts', entityId: 'msg-2' })
    expect(deepLinkFromPushData({ deep_link: 'not a url', request_id: 42 })).toBeNull()
  })
})

 it('unwraps direct APNs data and rejects unrelated origins', () => {
   expect(deepLinkFromPushData({data:{deep_link:'scholarcal://invitations/inv-7'}})).toEqual({tab:'assistant',entityId:'inv-7'})
   expect(parseDeepLink('https://evil.example/events/private-id')).toBeNull()
   expect(parseDeepLink('/dashboard?event=event-7')).toEqual({tab:'calendar',entityId:'event-7'})
 })

describe('study nudge links (STD-004/STD-006)', () => {
  it('TC-STD-006-05 opens the Study view from the native link, the web link, and the nudge payload', () => {
    expect(parseDeepLink('scholarcal://notes/study')).toEqual({ tab: 'notes', entityId: 'study' })
    expect(parseDeepLink('https://scholarcal.com/notes?study=due')).toEqual({ tab: 'notes', entityId: 'study' })
    expect(parseDeepLink('/notes?study=due')).toEqual({ tab: 'notes', entityId: 'study' })
    expect(deepLinkFromPushData({ aps: {}, data: { kind: 'study_nudge', url: '/notes?study=due', deep_link: 'scholarcal://notes/study', note_id: 'n1' } }))
      .toEqual({ tab: 'notes', entityId: 'study' })
    expect(parseDeepLink('scholarcal://notes/note-456')).toEqual({ tab: 'notes', entityId: 'note-456' })
  })
})
