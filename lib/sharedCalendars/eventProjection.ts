export type ProjectableCalendarEvent = {
  shared_calendar_id?: string | null
  source_metadata?: Record<string, unknown> | null
}

const TRUE_VALUES = new Set(['1', 'true', 'yes'])

/**
 * Shared-calendar projections fail closed. Older or incomplete clients that
 * request an explicit shared-calendar subset without declaring the Personal
 * calendar cannot accidentally receive personal events.
 */
export function resolveIncludePersonalEvents(
  rawValue: string | null,
  sharedCalendarsFiltered: boolean,
): boolean {
  if (rawValue === null) return !sharedCalendarsFiltered
  return TRUE_VALUES.has(rawValue.trim().toLowerCase())
}

export function eventBelongsToCalendarProjection(
  event: ProjectableCalendarEvent,
  options: {
    includePersonal: boolean
    includePublicHolidays: boolean
    visibleSharedCalendarIds: ReadonlySet<string>
  },
): boolean {
  if (options.includePersonal) return true

  const sharedCalendarId = event.shared_calendar_id
  if (sharedCalendarId && options.visibleSharedCalendarIds.has(sharedCalendarId)) {
    return true
  }

  return options.includePublicHolidays
    && event.source_metadata?.kind === 'public_holiday'
}
