import type { PendingRequest } from './pendingRequests'

export type NotificationRequest = <T>(path: string, init?: RequestInit) => Promise<T>
export const NOTIFICATIONS_CHANGED = 'scholarcal:notifications-changed'

export async function browserNotificationRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: 'include', ...init, signal: init.signal ?? AbortSignal.timeout(20_000) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.success === false) throw new Error(body.error ?? body.message ?? 'Could not save your response. Please try again.')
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
      const slot = candidateId == null ? invitation.proposedTimes?.[0] : invitation.proposedTimes?.find(time => time.id === candidateId)
      if (decision === 'accept' && (!slot || !(Date.parse(slot.end) > Date.parse(slot.start)))) {
        throw new Error('Choose an available proposed time first.')
      }
      path = '/api/agent/negotiate'
      method = 'PATCH'
      body = { messageId: ref.messageId, decision,
        ...(decision === 'accept' && slot && { acceptedTime: { start: slot.start, end: slot.end } }) }
    } else if ('calendarInvitationId' in ref) {
      path = `/api/shared-calendar-invitations/${encodeURIComponent(ref.calendarInvitationId)}/respond`; body = { decision }
    } else if ('invitationId' in ref) {
      path = `/api/calendar-invitations/${encodeURIComponent(ref.invitationId)}/${decision}`
    } else if ('calendarId' in ref) {
      path = `/api/calendars/${encodeURIComponent(ref.calendarId)}/${decision}`
    } else {
      throw new Error('Open the shared calendar invitation link to respond.')
    }
    const result = await this.request<{ success?: boolean; error?: string }>(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (result.success === false) throw new Error(result.error ?? 'Your response was not saved.')
    announceResponse()
  }

  async counter(invitation: PendingRequest, start: string) {
    const ref = invitation.acceptRef
    if (!('negotiationId' in ref || 'messageId' in ref)) throw new Error('This invitation does not support another time.')
    const date = new Date(start)
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) throw new Error('Choose a future start time.')
    const first = invitation.proposedTimes?.[0]
    const minutes = invitation.durationMinutes || (first && (Date.parse(first.end) - Date.parse(first.start)) / 60000) || 30
    const slot = { start: date.toISOString(), end: new Date(date.getTime() + minutes * 60000).toISOString() }
    const booking = 'negotiationId' in ref
    const path = booking ? `/api/agent-bookings/negotiations/${encodeURIComponent(ref.negotiationId)}/respond` : '/api/agent/negotiate'
    const result = await this.request<{ success?: boolean; message?: string }>(path, {
      method: booking ? 'POST' : 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(booking
        ? { decision: 'counter', ...slot, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }
        : { messageId: ref.messageId, decision: 'counter', counterTimes: [slot] }),
    })
    if (result.success === false) throw new Error(result.message ?? 'The proposed time could not be sent.')
    announceResponse()
  }
}

export function announceResponse() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
    window.dispatchEvent(new Event('eventsUpdated'))
  }
}

export function invitationTime(invitation: PendingRequest, selected?: string): string {
  const slot = invitation.proposedTimes?.find(item => item.id === selected) ?? invitation.proposedTimes?.[0]
  if (!slot) return invitation.subtitle
  const format = (date: string) => new Date(date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })
  return `${format(slot.start)} – ${new Date(slot.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}`
}
