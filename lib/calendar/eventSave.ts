export type EventSaveConflict = {
  title?: string
  start_time?: string
  end_time?: string
  start?: string
  end?: string
}

export class EventSaveError extends Error {
  readonly canOverride: boolean
  readonly conflicts: EventSaveConflict[]

  constructor(body: Record<string, any>, status: number) {
    super(typeof body.error === 'string' ? body.error : `Could not save the event (${status}).`)
    this.name = 'EventSaveError'
    this.canOverride = status === 409 && body.code === 'SCHEDULE_CONFLICT' && body.requires_override === true
    this.conflicts = this.canOverride && Array.isArray(body.conflicts) ? body.conflicts : []
  }
}

export async function updateCalendarEvent(eventId: string, data: Record<string, unknown>) {
  const response = await fetch('/api/events', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ ...data, id: eventId }),
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new EventSaveError(body, response.status)
  return body
}
