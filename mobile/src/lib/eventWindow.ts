/**
 * IOS-010: merge a refreshed window of events into the calendar cache.
 *
 * `/api/unified/events` returns every event overlapping the requested window
 * (start_time <= end AND end_time >= start), so for that window the response is
 * authoritative: a cached event that overlaps it but is missing from the
 * response was deleted (or cancelled away) and must leave the cache. Otherwise
 * a deleted event keeps feeding the Control Center "Next event" control and the
 * pinned countdown. Events outside the window are kept as they are.
 *
 * Only events that lie entirely inside the window are evicted: providers do
 * not all use overlap semantics (Canvas is filtered by end time), so an event
 * crossing a window edge may be legitimately absent. Such an event is checked
 * when the neighbouring window that fully contains it is refreshed.
 */
export type WindowEvent = { id: string; provider?: string | null; start_time: string; end_time?: string | null }

export function windowEventKey(event: WindowEvent) {
  return `${event.provider}-${event.id}`
}

function insideWindow(event: WindowEvent, start: number, end: number) {
  const from = Date.parse(event.start_time)
  const to = event.end_time ? Date.parse(event.end_time) : from
  if (!Number.isFinite(from)) return false
  return from >= start && (Number.isFinite(to) ? to : from) <= end
}

export function mergeEventWindow<T extends WindowEvent>(current: T[], incoming: T[], windowStart: Date, windowEnd: Date): T[] {
  const start = windowStart.getTime()
  const end = windowEnd.getTime()
  const fresh = new Set(incoming.map(windowEventKey))
  const merged = new Map<string, T>()
  for (const event of current) {
    const key = windowEventKey(event)
    if (!fresh.has(key) && insideWindow(event, start, end)) continue
    merged.set(key, event)
  }
  for (const event of incoming) merged.set(windowEventKey(event), event)
  return [...merged.values()]
}
