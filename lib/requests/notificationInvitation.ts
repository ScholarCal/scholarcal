import { announceResponse, type NotificationRequest } from './invitationActions'
import type { InAppNotification } from '../notifications/inApp'
import type { PendingRequest } from './pendingRequests'

export type Invitation = { kind: 'contact' | 'event'; id: string }
  | { kind: 'assignment'; id: string; eventId: string }
type Answer = 'accept' | 'decline'
export type InvitationTap = { invitation: Invitation; action: Answer | 'reschedule' }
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

export function invitationTap(actionId: string | undefined, payload?: Record<string, unknown>): InvitationTap | null {
  const invitation = notificationInvitation(payload)
  if (!invitation) return null
  const prefix = invitation.kind === 'contact' ? 'CONTACT_' : 'EVENT_'
  const action = actionId === prefix + 'ACCEPT' ? 'accept'
    : actionId === prefix + 'DECLINE' ? 'decline'
    : invitation.kind !== 'contact' && actionId === 'EVENT_RESCHEDULE' ? 'reschedule' : null
  return action && { invitation, action }
}

/** One actionable card per open request. Keep unrelated updates and receipts
 * visible even when they refer to the same conversation. */
export function separateNotices(notices: InAppNotification[], requests: PendingRequest[]) {
  const active = new Set(requests.flatMap(item => [item.id,
    ...('negotiationId' in item.acceptRef ? [item.acceptRef.negotiationId] : [])]))
  return notices.filter(({ payload }) => {
    if (!payload || (payload.decision != null && payload.decision !== 'counter')) return true
    if (!['calendar_invitation', 'calendar_invitation_received', 'meeting_request', 'a2a_meeting_proposal',
      'a2a_scheduling_update', 'a2a_reschedule'].includes(String(payload.kind))) return true
    return ![payload.invitation_id, payload.agent_message_id, payload.negotiation_id]
      .some(id => typeof id === 'string' && active.has(id))
  })
}

export async function answerNotification(request: NotificationRequest, invitation: Invitation, decision: Answer) {
  const { kind, id } = invitation
  const path = kind === 'assignment' ? '/api/assignments'
    : kind === 'contact' ? '/api/contacts/requests/' + id + '/' + decision
    : '/api/calendar-invitations/' + id + '/' + decision
  const result = await request<{ success?: boolean; error?: string }>(path, {
    method: kind === 'assignment' ? 'PATCH' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(kind === 'assignment'
      ? { id, status: decision === 'accept' ? 'in_progress' : 'declined', from_invitation: true } : {}),
  })
  if (result.success === false) throw new Error(result.error ?? 'Could not save your response.')
  announceResponse()
}

type AssignedEvent = { id: string; title: string | null; start_time: string; end_time: string; all_day: boolean }

export async function loadAssignedEvent(request: NotificationRequest, eventId: string) {
  const { data } = await request<{ data: { event?: AssignedEvent } }>(
    `/api/events/${encodeURIComponent(eventId)}/assignments`,
  )
  if (data.event?.id !== eventId) throw new Error('This assignment is no longer available.')
  return { ...data.event, title: data.event.title || 'Assigned event' }
}
