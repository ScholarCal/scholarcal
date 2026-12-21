/**
 * Cross-provider public-holiday deduplication.
 *
 * Google and Microsoft each sync their own holiday calendar, storing the same
 * holiday as two unrelated external_events rows — often with different titles
 * ("Independence Day" vs "Independence Day (United States)") and start dates
 * skewed ±1 day by all-day timezone handling.
 *
 * Signal-bearing events (whose calendar id / course name / title mentions
 * "holiday" — Google holiday calendars and the public-holiday API qualify)
 * anchor the holiday set. All-day events without a signal (Microsoft's
 * holiday calendars have opaque GUID ids) are deduped ONLY against those
 * anchors, so unrelated same-title all-day events are never dropped.
 */

export type HolidayDedupEvent = {
  id: string
  title: string
  start_time: string
  all_day?: boolean | null
  course_name?: string | null
  course_context_code?: string | null
  external_calendar_id?: string | null
}

const OBSERVED_MARKERS = /observed|substitute/

/** Lowercase, collapse whitespace, strip a trailing region parenthetical.
 *  "(observed)"/"(substitute)" are canonicalized to a single "(observed)" key
 *  so cross-provider variants of the SAME shifted holiday merge, while staying
 *  distinct from the actual-date holiday (e.g. observed July 3 vs July 4). */
export function normalizeHolidayTitle(title: string): string {
  const collapsed = title.toLowerCase().replace(/\s+/g, ' ').trim()
  const match = collapsed.match(/^(.*?)\s*\(([^)]*)\)$/)
  if (match) {
    const base = match[1].trim()
    if (OBSERVED_MARKERS.test(match[2])) {
      return `${base} (observed)`
    }
    return base
  }
  return collapsed
}

/**
 * Well-known US holiday / observance names that appear on the Google and
 * Microsoft holiday calendars. Two same-day rows both titled e.g. "Independence
 * Day" or "Valentine's Day" are unmistakably the same holiday even when neither
 * row carries a "holiday" calendar/course signal (a local iCal feed or an
 * opaque provider GUID — Microsoft's holiday calendar id is a GUID). Matching a
 * curated name list — not arbitrary same-title events — keeps the dedup
 * targeted so ordinary events are never dropped.
 */
const KNOWN_HOLIDAY_NAMES =
  /\b(new year'?s?( day| eve)?|martin luther king|mlk|presidents'?|washington'?s birthday|memorial day|juneteenth|independence day|labor day|columbus day|indigenous peoples'?|veterans'? day|thanksgiving|christmas|valentine'?s day|easter|mother'?s day|father'?s day|halloween|st\.? ?patrick'?s day|cinco de mayo|good friday|flag day|groundhog day|earth day|tax day|administrative professionals'? day|peace officers'? memorial day|boss'?s day|patriot'?s day|election day|new year)\b/

export function isKnownHolidayName(title?: string | null): boolean {
  return KNOWN_HOLIDAY_NAMES.test((title ?? '').toLowerCase())
}

export function hasHolidaySignal(event: {
  title?: string | null
  course_name?: string | null
  external_calendar_id?: string | null
}): boolean {
  return (
    (event.external_calendar_id ?? '').toLowerCase().includes('holiday') ||
    (event.course_name ?? '').toLowerCase().includes('holiday') ||
    (event.title ?? '').toLowerCase().includes('holiday') ||
    isKnownHolidayName(event.title)
  )
}

function hasCourseContext(event: {
  course_name?: string | null
  course_context_code?: string | null
}): boolean {
  return Boolean(event.course_name) || Boolean(event.course_context_code)
}

function epochDay(iso: string): number | null {
  const time = new Date(iso).getTime()
  if (Number.isNaN(time)) return null
  return Math.floor(time / (24 * 60 * 60 * 1000))
}

/**
 * Ids of events that `dedupeHolidays` would DROP as redundant duplicates.
 * Used by the one-time cleanup endpoint to physically remove stale local
 * holiday rows (safe: local rows are not re-created by provider syncs).
 */
export function redundantHolidayIds<T extends HolidayDedupEvent>(events: T[]): string[] {
  const kept = new Set(dedupeHolidays(events).map((e) => e.id))
  return events.filter((e) => !kept.has(e.id)).map((e) => e.id)
}

export function dedupeHolidays<T extends HolidayDedupEvent>(events: T[]): T[] {
  // Pass 1 — anchors: first signal-bearing event per (normalized title,
  // ±1-day bucket) is the keeper.
  const anchors = new Map<string, Array<{ day: number; id: string }>>()

  for (const event of events) {
    if (!hasHolidaySignal(event)) continue
    // Coursework titled like a holiday is never an anchor (or a duplicate).
    if (hasCourseContext(event)) continue
    const day = epochDay(event.start_time)
    if (day === null) continue
    const key = normalizeHolidayTitle(event.title)

    const entries = anchors.get(key) ?? []
    if (!entries.some((entry) => Math.abs(entry.day - day) <= 1)) {
      entries.push({ day, id: event.id })
      anchors.set(key, entries)
    }
  }

  // Pass 2 — keep anchors; drop signal-bearing duplicates, all-day events,
  // and context-free timed twins (Canvas ICS imports holidays as 1-hour
  // timed events) that match an anchor within ±1 day. Events with a course
  // context are real coursework and always survive.
  return events.filter((event) => {
    const day = epochDay(event.start_time)
    if (day === null) return true
    const key = normalizeHolidayTitle(event.title)
    const entries = anchors.get(key)
    const matchingAnchor = entries?.find((entry) => Math.abs(entry.day - day) <= 1)
    if (!matchingAnchor) return true

    // Real coursework titled like a holiday is never a holiday duplicate.
    if (hasCourseContext(event)) return true

    if (hasHolidaySignal(event)) {
      return matchingAnchor.id === event.id
    }
    return false
  })
}
