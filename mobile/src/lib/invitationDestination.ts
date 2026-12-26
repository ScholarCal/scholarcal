import type { DeepLinkTarget } from '../types'
import type { InvitationTap } from '../../../lib/requests/notificationInvitation'

// Incoming invitations have an invitation ID, not access to the sender's
// calendar event. Contacts shows the recipient's full event preview.
export function invitationDestination(tap: InvitationTap): DeepLinkTarget {
  const { invitation } = tap
  const target: DeepLinkTarget = invitation.kind === 'assignment'
    ? { tab: 'calendar', entityId: invitation.eventId, assignedEvent: tap.action === 'reschedule' }
    : { tab: 'contacts', entityId: invitation.id }
  if (tap.action !== 'reschedule') target.invitation = tap
  return target
}
