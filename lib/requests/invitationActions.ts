import type { PendingRequest } from './pendingRequests'

export type NotificationRequest = <T>(path: string, init?: RequestInit) => Promise<T>
export const NOTIFICATIONS_CHANGED = 'scholarcal:notifications-changed'

export async function browserNotificationRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: 'include', ...init, signal: init.signal ?? AbortSignal.timeout(20_000) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.success === false) throw new Error(body.error ?? 'Could not save your response. Please try again.')
  return body as T
}

/** Only authoritative request references become mutations; never infer IDs from chat text. */
export class InvitationActions {
  constructor(private readonly request: NotificationRequest) {}

  async respond(invitation: PendingRequest, decision: 'accept' | 'decline', candidateId?: string) {
    const ref = invitation.acceptRef
    let path: string
    let body: Record<string, unknown> = {}
    let method = 'POST'
    if ('negotiationId' in ref) {
      const selected = candidateId ?? ref.candidateId
      if (decision === 'accept' && (!selected || !invitation.proposedTimes?.some(slot => slot.id === selected))) {
        throw new Error('Choose an available proposed time first.')
      }
      path = `/api/agent-bookings/negotiations/${encodeURIComponent(ref.negotiationId)}/respond`
      body = decision === 'accept' ? { decision, candidateId: selected } : { decision }
    } else if ('messageId' in ref) {
      path = '/api/agent/negotiate'; method = 'PATCH'; body = { messageId: ref.messageId, decision }
    } else if ('calendarInvitationId' in ref) {
      path = `/api/shared-calendar-invitations/${encodeURIComponent(ref.calendarInvitationId)}/respond`; body = { decision }
    } else if ('invitationId' in ref) {
      path = `/api/calendar-invitations/${encodeURIComponent(ref.invitationId)}/${decision}`
    } else {
      throw new Error('Open the shared calendar invitation link to respond.')
    }
    const result = await this.request<{ success?: boolean; error?: string }>(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (result.success === false) throw new Error(result.error ?? 'Your response was not saved.')
    this.announce()
  }

  async counter(invitation: PendingRequest, start: string) {
    if (!('negotiationId' in invitation.acceptRef)) throw new Error('This invitation does not support another time.')
    const date = new Date(start)
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw new Error('Choose a future start time.')
    await this.request(`/api/agent-bookings/negotiations/${encodeURIComponent(invitation.acceptRef.negotiationId)}/respond`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'counter', start: date.toISOString(), end: new Date(date.getTime() + (invitation.durationMinutes ?? 30) * 60_000).toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }),
    })
    this.announce()
  }

  private announce() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
      window.dispatchEvent(new Event('eventsUpdated'))
    }
  }
}

export function invitationTime(invitation: PendingRequest, selected?: string): string {
  const slot = invitation.proposedTimes?.find(item => item.id === selected) ?? invitation.proposedTimes?.[0]
  if (!slot) return invitation.subtitle
  const format = (date: string) => new Date(date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  return `${format(slot.start)} – ${new Date(slot.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}`
}
