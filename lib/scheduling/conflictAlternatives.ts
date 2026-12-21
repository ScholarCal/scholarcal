export type KnownCalendarConflict = {
  start_time: string
  end_time: string
}

export type ConflictAlternative = {
  start: string
  end: string
  display: string
}

export type ConflictAlternativeOptions = {
  timezone: string
  /** Number of 24-hour periods to search after the requested start. */
  maxSearchDays?: number
}

export const DEFAULT_CONFLICT_ALTERNATIVE_SEARCH_DAYS = 7
export const MAX_CONFLICT_ALTERNATIVE_SEARCH_DAYS = 14

type BusyInterval = { start: number; end: number }

function normalizedSearchDays(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) return DEFAULT_CONFLICT_ALTERNATIVE_SEARCH_DAYS
  return Math.min(MAX_CONFLICT_ALTERNATIVE_SEARCH_DAYS, Math.max(1, Math.floor(value)))
}

function normalizeBusyIntervals(conflicts: KnownCalendarConflict[]): BusyInterval[] {
  return conflicts
    .map((conflict) => ({
      start: new Date(conflict.start_time).getTime(),
      end: new Date(conflict.end_time).getTime(),
    }))
    .filter((interval) => Number.isFinite(interval.start) && Number.isFinite(interval.end) && interval.end > interval.start)
    .sort((left, right) => left.start - right.start || left.end - right.end)
}

function formatter(
  timezone: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: timezone })
  } catch {
    return new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' })
  }
}

function localDateKey(date: Date, timezone: string): string {
  return formatter(timezone, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

/**
 * Format an alternative without hiding a date boundary. In particular, an
 * interval such as 11:30 PM–1:30 AM includes both dates in the label.
 */
export function formatConflictAlternative(
  requestedStart: Date,
  alternativeStart: Date,
  alternativeEnd: Date,
  timezone: string,
): string {
  const time = formatter(timezone, { hour: 'numeric', minute: '2-digit' })
  const date = formatter(timezone, { month: 'short', day: 'numeric' })
  const requestedDate = localDateKey(requestedStart, timezone)
  const startDate = localDateKey(alternativeStart, timezone)
  const endDate = localDateKey(alternativeEnd, timezone)

  if (startDate !== endDate) {
    return `${date.format(alternativeStart)}, ${time.format(alternativeStart)}–${date.format(alternativeEnd)}, ${time.format(alternativeEnd)}`
  }
  if (requestedDate !== startDate) {
    return `${date.format(alternativeStart)}, ${time.format(alternativeStart)}–${time.format(alternativeEnd)}`
  }
  return `${time.format(alternativeStart)}–${time.format(alternativeEnd)}`
}

/**
 * Find the earliest deterministic alternative at or after the requested
 * start. Every candidate retains the exact requested duration and is checked
 * against the complete supplied local busy set before it is returned.
 *
 * Callers must supply all active local conflicts in the bounded search window.
 * If that busy window could not be loaded, callers should not offer a slot.
 */
export function findConflictAlternative(
  requestedStart: Date,
  requestedEnd: Date,
  conflicts: KnownCalendarConflict[],
  options: ConflictAlternativeOptions,
): ConflictAlternative | null {
  const requestedStartMs = requestedStart.getTime()
  const requestedEndMs = requestedEnd.getTime()
  const durationMs = requestedEndMs - requestedStartMs
  if (!Number.isFinite(durationMs) || !Number.isFinite(requestedStartMs) || durationMs <= 0) return null

  const searchEnd = requestedStartMs + normalizedSearchDays(options.maxSearchDays) * 24 * 60 * 60 * 1000
  const busy = normalizeBusyIntervals(conflicts)
  let candidateStart = requestedStartMs

  for (const interval of busy) {
    if (interval.end <= candidateStart) continue

    const candidateEnd = candidateStart + durationMs
    if (interval.start >= candidateEnd) break

    // This candidate overlaps. Moving to the busy interval's end preserves
    // duration and deterministically advances through adjacent busy periods.
    candidateStart = interval.end
    if (candidateStart + durationMs > searchEnd) return null
  }

  const candidateEnd = candidateStart + durationMs
  if (candidateEnd <= candidateStart || candidateEnd > searchEnd) return null

  // Final defense against regressions in the scan above: never return a slot
  // until it has been rechecked against every known interval.
  const stillConflicts = busy.some((interval) => interval.start < candidateEnd && interval.end > candidateStart)
  if (stillConflicts) return null

  const start = new Date(candidateStart)
  const end = new Date(candidateEnd)
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    display: formatConflictAlternative(requestedStart, start, end, options.timezone),
  }
}
