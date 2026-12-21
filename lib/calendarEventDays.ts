// ── Multi-day event coverage ────────────────────────────────────────────────
// Calendars bucket events by day. A single-day event lands on its start day;
// a multi-day event (a trip, conference, or work trip) must appear on every day
// it spans. These helpers turn an event's stored [start_time, end_time) window
// into the inclusive range of local calendar days it covers.
//
// This module lives in the root `lib/` and imports nothing, because both the
// Next.js web app and the Capacitor client under `mobile/` consume it. The
// mobile app is a separate Vite bundle that shares no React components with
// web, so anything both must agree on has to be dependency-free plain TS —
// the same arrangement as `lib/monthScroll`. Keep it that way: an import of
// `@/…` here would break the mobile build.

export type DayCoverageEvent = {
  start_time: string
  end_time?: string | null
  all_day?: boolean | null
}

/** Parse a timestamp to a local Date for day-matching. All-day timestamps use
 *  the date portion directly so a UTC-midnight value is not shifted to the
 *  previous local day. Mirrors the per-view parsing the calendars already use. */
export function parseEventLocalDate(value: string, allDay?: boolean | null): Date {
  if (allDay) {
    const [y, m, d] = value.slice(0, 10).split('-').map(Number)
    if (y && m && d) return new Date(y, m - 1, d)
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number)
    return new Date(y, m - 1, d)
  }
  const parsed = new Date(value)
  if (!Number.isNaN(parsed.getTime())) return parsed
  const fixed = new Date(value.replace(' ', 'T'))
  return fixed
}

function toLocalMidnight(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** Inclusive first and last local calendar day an event occupies. */
export function eventCoveredDayRange(event: DayCoverageEvent): { start: Date; end: Date } {
  const startDay = toLocalMidnight(parseEventLocalDate(event.start_time, event.all_day))
  if (!event.end_time) return { start: startDay, end: startDay }

  const allDay = event.all_day === true
  const endParsed = parseEventLocalDate(event.end_time, allDay)
  if (Number.isNaN(endParsed.getTime())) return { start: startDay, end: startDay }

  let endDay = toLocalMidnight(endParsed)
  // Stored end is exclusive: an all-day window ends at the next midnight, and a
  // timed window ending exactly at midnight closes at the prior day. Step back
  // one day so the inclusive last covered day is correct.
  const endsAtMidnight = allDay || (endParsed.getHours() === 0 && endParsed.getMinutes() === 0 && endParsed.getSeconds() === 0)
  if (endsAtMidnight && endDay.getTime() > startDay.getTime()) {
    endDay = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() - 1)
  }
  if (endDay.getTime() < startDay.getTime()) endDay = startDay
  return { start: startDay, end: endDay }
}

/** True when `day` is one of the local calendar days the event covers. */
export function eventCoversDay(event: DayCoverageEvent, day: Date): boolean {
  const target = toLocalMidnight(day).getTime()
  const { start, end } = eventCoveredDayRange(event)
  return target >= start.getTime() && target <= end.getTime()
}

/** True when the event spans more than one local calendar day. */
export function isMultiDayEvent(event: DayCoverageEvent): boolean {
  const { start, end } = eventCoveredDayRange(event)
  return end.getTime() > start.getTime()
}

/**
 * Every local calendar day the event covers that also falls inside
 * [rangeStart, rangeEnd] (both inclusive, compared at local midnight).
 *
 * This is the overlap form the day-bucketing views need. Filtering on
 * `start_time` alone drops a trip on every day but its first, and drops it
 * entirely when it began before the visible window.
 */
export function eventDaysInRange(
  event: DayCoverageEvent,
  rangeStart: Date,
  rangeEnd: Date,
): Date[] {
  const { start, end } = eventCoveredDayRange(event)
  const from = Math.max(start.getTime(), toLocalMidnight(rangeStart).getTime())
  const to = Math.min(end.getTime(), toLocalMidnight(rangeEnd).getTime())
  if (from > to) return []

  const days: Date[] = []
  const cursor = new Date(from)
  // Step by calendar date, not by 24h, so a DST transition does not skip or
  // duplicate a day.
  while (cursor.getTime() <= to) {
    days.push(new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate()))
    cursor.setDate(cursor.getDate() + 1)
  }
  return days
}

/** True when the event covers any local calendar day in the inclusive range. */
export function eventOverlapsDayRange(
  event: DayCoverageEvent,
  rangeStart: Date,
  rangeEnd: Date,
): boolean {
  const { start, end } = eventCoveredDayRange(event)
  return start.getTime() <= toLocalMidnight(rangeEnd).getTime()
    && end.getTime() >= toLocalMidnight(rangeStart).getTime()
}

/** Local-day key (YYYY-MM-DD) that identifies one calendar cell. */
export function localDayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Longest span one event may be fanned across. Guards against a corrupt
 *  end_time (years away) turning one row into thousands of buckets. */
const MAX_COVERED_DAYS = 366

/**
 * Bucket events by every local day they cover, keyed by `localDayKey`.
 *
 * A month grid has 42 cells; testing every event against every cell on each
 * render parses dates 42×N times, and the dashboard re-renders on every
 * scroll tick that changes the visible month. Bucketing once per event list
 * makes each cell an O(1) lookup. Event order within a day is preserved.
 */
export function groupEventsByDay<T extends DayCoverageEvent>(events: readonly T[]): Map<string, T[]> {
  const byDay = new Map<string, T[]>()
  for (const event of events) {
    const { start, end } = eventCoveredDayRange(event)
    if (Number.isNaN(start.getTime())) continue
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate())
    for (let step = 0; step < MAX_COVERED_DAYS && cursor.getTime() <= end.getTime(); step++) {
      const key = localDayKey(cursor)
      const bucket = byDay.get(key)
      if (bucket) bucket.push(event)
      else byDay.set(key, [event])
      cursor.setDate(cursor.getDate() + 1)
    }
  }
  return byDay
}
