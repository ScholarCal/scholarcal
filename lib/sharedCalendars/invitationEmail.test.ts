import { describe, expect, it } from 'vitest'
import { buildSharedCalendarInvitationEmail } from './invitationEmail'

describe('shared calendar invitation email', () => {
  it.each([
    ['viewer' as const, 'a viewer', 'only the owner and editors can make changes'],
    ['editor' as const, 'an editor', 'view, add, and edit events'],
  ])('explains the stored %s role', (role, roleLabel, permissionCopy) => {
    const email = buildSharedCalendarInvitationEmail({
      inviterName: 'Ethan',
      calendarName: 'Family Calendar',
      role,
      joinUrl: 'https://scholarcal.com/join/opaque-token',
    })

    expect(email.subject).toBe('Ethan invited you to “Family Calendar” on ScholarCal')
    expect(email.body).toContain(`as ${roleLabel}`)
    expect(email.body).toContain(permissionCopy)
    expect(email.body).toContain('https://scholarcal.com/join/opaque-token')
  })
})
