/**
 * Unified "requests" model — the accept/decline surface for incoming
 * meeting proposals and shared-calendar invitations. Pure normalizers so
 * the shapes are testable without a DB; the route feeds real rows in.
 */

export type PendingRequest = {
  kind: 'meeting' | 'calendar_invite' | 'event_invite'
  id: string
  title: string
  from: string
  subtitle: string
  acceptRef:
    | { messageId: string }
    | {
        a2aRequestId: string
        negotiationId: string
        candidateId: string | null
        localAgentId: string
      }
    | { calendarId: string }
    | { calendarInvitationId: string }
    | { invitationId: string }
  proposedTimes?: Array<{ id: string; start: string; end: string }>
  durationMinutes?: number
}

export function normalizeEventInvite(row: {
  id: string
  event_title: string
  sender_name: string
  proposed_start_time: string
  proposed_end_time?: string
}): PendingRequest {
  return {
    kind: 'event_invite',
    id: row.id,
    title: row.event_title,
    from: row.sender_name,
    subtitle: `Invited you for ${formatSlot(row.proposed_start_time)}`,
    acceptRef: { invitationId: row.id },
    ...(row.proposed_end_time ? { proposedTimes: [{ id: row.id, start: row.proposed_start_time, end: row.proposed_end_time }] } : {}),
  }
}

function formatSlot(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export type MeetingMessageRow = {
  id: string
  fromDisplayName: string
  subject: string | null
  negotiationId: string | null
  payload: { title?: string; proposedTimes?: Array<{ start: string; end: string }> } | null
}

export function normalizeMeetingRequest(row: MeetingMessageRow): PendingRequest {
  const title = row.payload?.title ?? row.subject ?? 'Meeting request'
  const firstSlot = row.payload?.proposedTimes?.[0]
  const subtitle = firstSlot
    ? `Proposed ${formatSlot(firstSlot.start)}`
    : `${row.fromDisplayName} proposed a meeting`
  return {
    kind: 'meeting',
    id: row.id,
    title,
    from: row.fromDisplayName,
    subtitle,
    acceptRef: { messageId: row.id },
    proposedTimes: row.payload?.proposedTimes?.map((slot, index) => ({ ...slot, id: String(index) })),
  }
}

export type A2AMeetingRequestRow = {
  id: string
  negotiationId: string
  localAgentId: string
  fromDisplayName: string
  title: string
  durationMinutes: number
  candidates: Array<{ id: string; start: string; end: string }>
}

export function normalizeA2AMeetingRequest(row: A2AMeetingRequestRow): PendingRequest {
  const firstSlot = row.candidates[0]
  return {
    kind: 'meeting',
    id: row.id,
    title: row.title,
    from: row.fromDisplayName,
    subtitle: firstSlot
      ? `Proposed ${formatSlot(firstSlot.start)}`
      : `${row.fromDisplayName} proposed a meeting`,
    acceptRef: {
      a2aRequestId: row.id,
      negotiationId: row.negotiationId,
      candidateId: firstSlot?.id ?? null,
      localAgentId: row.localAgentId,
    },
    proposedTimes: row.candidates,
    durationMinutes: row.durationMinutes,
  }
}

export type CalendarInviteRow = {
  id?: string
  calendar_id: string
  calendar_name: string
  owner_name: string | null
  role: 'editor' | 'viewer'
}

export function normalizeCalendarInvite(row: CalendarInviteRow): PendingRequest {
  return {
    kind: 'calendar_invite',
    id: row.id ?? row.calendar_id,
    title: row.calendar_name,
    from: row.owner_name ?? 'Someone',
    subtitle:
      row.role === 'editor'
        ? 'Invited you to edit this shared calendar'
        : 'Invited you to view this shared calendar',
    acceptRef: row.id ? { calendarInvitationId: row.id } : { calendarId: row.calendar_id },
  }
}
