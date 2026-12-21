export const CALENDAR_VISIBILITY_STORAGE_KEY = 'scholarcal.calendar.visible_ids'
export const CALENDAR_VISIBILITY_CHANGED_EVENT = 'scholarcalCalendarVisibilityChanged'

function uniqueCalendarIds(values: unknown): string[] | null {
  if (!Array.isArray(values)) return null
  return Array.from(new Set(values.filter((value): value is string => (
    typeof value === 'string' && value.trim().length > 0
  ))))
}

export function parseVisibleCalendarIds(value: string | null): string[] | null {
  if (value === null) return null
  try {
    return uniqueCalendarIds(JSON.parse(value))
  } catch {
    return null
  }
}

export function filterToVisibleCalendars<T extends { id: string }>(
  calendars: T[],
  visibleCalendarIds: string[] | null,
): T[] {
  if (visibleCalendarIds === null) return calendars
  const visible = new Set(visibleCalendarIds)
  return calendars.filter((calendar) => visible.has(calendar.id))
}

export function readVisibleCalendarIds(): string[] | null {
  if (typeof window === 'undefined') return null
  try {
    return parseVisibleCalendarIds(window.localStorage.getItem(CALENDAR_VISIBILITY_STORAGE_KEY))
  } catch {
    return null
  }
}

export function publishVisibleCalendarIds(calendarIds: string[]): void {
  if (typeof window === 'undefined') return
  const normalized = uniqueCalendarIds(calendarIds) ?? []
  try {
    window.localStorage.setItem(CALENDAR_VISIBILITY_STORAGE_KEY, JSON.stringify(normalized))
  } catch {
    // The in-memory update still works when storage is unavailable.
  }
  window.dispatchEvent(new CustomEvent(CALENDAR_VISIBILITY_CHANGED_EVENT, {
    detail: { calendarIds: normalized },
  }))
}

export function subscribeToVisibleCalendarIds(
  listener: (calendarIds: string[]) => void,
): () => void {
  if (typeof window === 'undefined') return () => {}
  const handleChange = (event: Event) => {
    const ids = uniqueCalendarIds((event as CustomEvent).detail?.calendarIds)
    if (ids !== null) listener(ids)
  }
  window.addEventListener(CALENDAR_VISIBILITY_CHANGED_EVENT, handleChange)
  return () => window.removeEventListener(CALENDAR_VISIBILITY_CHANGED_EVENT, handleChange)
}
