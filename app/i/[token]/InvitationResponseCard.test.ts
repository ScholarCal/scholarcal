import { describe, expect, it } from 'vitest'
import { formatInvitationTime } from '@/lib/invitations/invitationResponsePresentation'

describe('public invitation time formatting', () => {
  it('TC-IRP-01: renders a timed invitation in the visitor-selected timezone', () => {
    const formatted = formatInvitationTime({
      proposed_start_time: '2026-08-24T13:00:00.000Z',
      proposed_end_time: '2026-08-24T14:30:00.000Z',
      all_day: false,
    }, 'en-US', 'America/New_York')
    expect(formatted).toContain('9:00 AM')
    expect(formatted).toContain('10:30 AM')
    expect(formatted).toContain('EDT')
  })

  it('TC-IRP-02: preserves the calendar date for all-day invitations', () => {
    expect(formatInvitationTime({
      proposed_start_time: '2026-08-24T00:00:00.000Z',
      proposed_end_time: '2026-08-25T00:00:00.000Z',
      all_day: true,
    }, 'en-US', 'Pacific/Honolulu')).toContain('August 24, 2026')
  })
})
