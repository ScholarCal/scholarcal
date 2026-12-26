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
  eventDetails?: { description?: string | null; location?: string | null; message?: string | null }
}

/** Counters append a batch without removing earlier candidates. Rows in a
 * batch share the database transaction's created_at. Never offer an earlier
 * round when the new batch contains only rejected or owner-proposed times. */
export function currentOffer<T extends { created_at?: string }>(status: string, rows: T[]): T[] {
  if (status !== 'countered' || !rows.length || rows.some(row => !row.created_at)) return rows
  const latest = rows.reduce((last, row) => row.created_at! > last ? row.created_at! : last, '')
  return rows.filter(row => row.created_at === latest)
}

export function normalizeEventInvite(row: {
  id: string
  event_title: string
  sender_name: string
  proposed_start_time: string
  proposed_end_time?: string
  event_description?: string | null
  event_location?: string | null
  message?: string | null
}): PendingRequest {
  return {
    kind: 'event_invite',
    id: row.id,
    title: row.event_title,
    from: row.sender_name,
    subtitle: `Invited you for ${formatSlot(row.proposed_start_time)}`,
    acceptRef: { invitationId: row.id },
    eventDetails: { description: row.event_description, location: row.event_location, message: row.message },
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
  payload: {
    title?: string
    proposedTimes?: Array<{ start: string; end: string }>
    alternativeTimes?: Array<{ start: string; end: string }>
    durationMinutes?: number
  } | null
}

export function normalizeMeetingRequest(row: MeetingMessageRow): PendingRequest {
  const title = row.payload?.title ?? row.subject ?? 'Meeting request'
  const times = row.payload?.alternativeTimes ?? row.payload?.proposedTimes
  const proposedTimes = Array.isArray(times) ? times.flatMap((slot, index) =>
    typeof slot?.start === 'string' && typeof slot.end === 'string' && Date.parse(slot.end) > Date.parse(slot.start)
      ? [{ start: slot.start, end: slot.end, id: String(index) }] : []) : []
  const firstSlot = proposedTimes[0]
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
    proposedTimes,
    ...(typeof row.payload?.durationMinutes === 'number' && row.payload.durationMinutes > 0 && { durationMinutes: row.payload.durationMinutes }),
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
