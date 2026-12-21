export type Participant = {
  email: string
  name?: string
  source: 'Google' | 'Outlook' | 'ScholarCal'
  status: string | null
  connectionId?: string
}

const responses = new Map([
  ['accepted', 'accepted'], ['declined', 'declined'], ['tentative', 'tentative'],
  ['tentativelyAccepted', 'tentative'], ['needsAction', 'pending'], ['notResponded', 'pending'],
  ['pending', 'pending'], ['organizer', 'organizer'],
])

// Only keep the fields needed to render an RSVP. Never copy provider payloads.
export function providerAttendees(input: unknown) {
  const rows = new Map<string, Pick<Participant, 'email' | 'status'>>()
  if (Array.isArray(input)) for (const row of input) {
    const raw = row?.email ?? row?.emailAddress?.address
    if (typeof raw !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(raw.trim())) continue
    const email = raw.trim().toLowerCase()
    const response = row.responseStatus ?? row.status?.response ?? row.status
    rows.set(email, { email, status: responses.get(response) ?? null })
  }
  return Array.from(rows.values())
}

export function fixedInvitation(eventId: string, connectionId: string, timezone: string) {
  return {
    sender_event_id: eventId, connection_id: connectionId, kind: 'fixed', timezone,
    // Preserve the existing creation key across retries on either device.
    idempotency_key: `mobile-event-editor:${eventId}:${connectionId}`,
  }
}
