/**
 * Whether a connected agent's event write actually changes the event
 * (CRD-001): the connected-agent tariff charges nothing for a no-op, so the
 * shadow meter must not count one either.
 */

type EventRow = Record<string, unknown>

const TIME_FIELDS = new Set(['start_time', 'end_time'])

function same(field: string, current: unknown, requested: unknown): boolean {
  if (TIME_FIELDS.has(field) && typeof current === 'string' && typeof requested === 'string') {
    return Date.parse(current) === Date.parse(requested)
  }
  if (field === 'color' && typeof current === 'string' && typeof requested === 'string') {
    return current.toLowerCase() === requested.toLowerCase()
  }
  return (current ?? null) === (requested ?? null)
}

/**
 * True when at least one requested field differs from the stored event, or the
 * event moves to another calendar. `sharedCalendarId` is the resolved target
 * (null = Personal) or undefined when no move was requested.
 */
export function agentUpdateChangesEvent(
  event: EventRow,
  fields: Record<string, unknown>,
  sharedCalendarId?: string | null,
): boolean {
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined) continue
    if (!same(field, event[field], value)) return true
  }
  if (sharedCalendarId !== undefined && (event.shared_calendar_id ?? null) !== sharedCalendarId) return true
  return false
}

/**
 * True when another write landed between the route's read and the delegated
 * update (the stored version moved by more than this write's one step), so the
 * pre-read cannot judge whether this request changed anything.
 */
export function agentUpdateRaced(loadedVersion: unknown, writtenVersion: unknown): boolean {
  const before = Number(loadedVersion)
  const after = Number(writtenVersion)
  return Number.isFinite(before) && Number.isFinite(after) && after !== before + 1
}

/** Canceling an event that is already canceled changes nothing. */
export function agentCancelChangesEvent(event: EventRow): boolean {
  return event.status !== 'canceled' && event.status !== 'cancelled'
}
