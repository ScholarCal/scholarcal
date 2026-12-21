import { describe, expect, it } from 'vitest'
import { sharedCalendarInvitationCard } from './publicInvitation'

describe('shared calendar invitation link card', () => {
  it.each(['viewer', 'editor'] as const)('names the inviter and preserves the %s role', (role) => {
    const card = sharedCalendarInvitationCard({
      calendarId: 'calendar-1',
      calendarName: 'Family Calendar',
      calendarColor: '#123456',
      ownerName: 'Ethan',
      role,
    })
    expect(card.title).toBe('Join Ethan’s shared calendar')
    expect(card.description).toContain('“Family Calendar”')
    expect(card.description).toContain(role)
  })
})
