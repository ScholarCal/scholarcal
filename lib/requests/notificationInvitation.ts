import type { NotificationRequest } from './invitationActions'

type Invitation = { kind: 'contact' | 'event' | 'assignment'; id: string; eventId?: string }
type Answer = 'accept' | 'decline'
const validId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)

export function notificationInvitation(payload?: Record<string, unknown> | null): Invitation | null {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data as Record<string, unknown> : payload
  if (!data) return null
  if (data.kind === 'contact_request_received' || data.kind === 'contact_request') {
    const id = data.contact_request_id ?? data.request_id
    return validId(id) ? { kind: 'contact', id } : null
  }
  if ((data.kind === 'calendar_invitation_received' || data.kind === 'calendar_invitation') && validId(data.invitation_id)) {
    return { kind: 'event', id: data.invitation_id }
  }
  if (data.kind === 'event_assignment' && validId(data.assignment_id) && validId(data.event_id)) {
    return { kind: 'assignment', id: data.assignment_id, eventId: data.event_id }
  }
  return null
}

export function invitationTap(actionId: string | undefined, payload?: Record<string, unknown>) {
  const invitation = notificationInvitation(payload)
  if (!invitation) return null
  const prefix = invitation.kind === 'contact' ? 'CONTACT_' : 'EVENT_'
  const action = actionId === prefix + 'ACCEPT' ? 'accept' as const
    : actionId === prefix + 'DECLINE' ? 'decline' as const
    : invitation.kind !== 'contact' && actionId === 'EVENT_RESCHEDULE' ? 'reschedule' as const : null
  return action && { invitation, action }
}

export async function answerNotification(request: NotificationRequest, invitation: Invitation, decision: Answer) {
  const { kind, id } = invitation
  const path = kind === 'assignment' ? '/api/assignments'
    : kind === 'contact' ? '/api/contacts/requests/' + id + '/' + decision
    : '/api/calendar-invitations/' + id + '/' + decision
  const result = await request<{ success?: boolean; error?: string }>(path, {
    method: kind === 'assignment' ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(kind === 'assignment' ? { id, status: decision === 'accept' ? 'in_progress' : 'declined' } : {}),
  })
  if (result.success === false) throw new Error(result.error ?? 'Could not save your response.')
}
