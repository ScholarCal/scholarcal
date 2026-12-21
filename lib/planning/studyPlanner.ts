/**
 * Pure deterministic study block generator.
 * No I/O, no LLM calls, no side effects — fully testable in isolation.
 *
 * Design:
 *   - Walks forward in 15-min increments from scheduleStart
 *   - Rejects slots that overlap quiet hours, existing events, or exceed daily load cap
 *   - Schedules full blocks (preferredBlockMinutes) until totalMinutes reached
 *   - If remaining > 15 min after full blocks, appends a shorter final block
 *   - Titles are set in a final pass once total block count is known
 */

export type StudyPreferences = {
  quietHoursStart: number    // 24h integer (e.g. 22 = 10pm) in user's local time
  quietHoursEnd: number      // 24h integer (e.g. 8 = 8am) in user's local time
  maxDailyStudyHours: number // cap per calendar day
  preferredBlockMinutes: number // target block length
  /**
   * Breathing room around each block, in minutes. Applied both against
   * existing calendar events and between two generated blocks — without it the
   * walk advanced `cursor = slotEnd`, so a 3-hour plan came out as one
   * unbroken 3-hour wall with no time to stand up between blocks.
   */
  bufferMinutes?: number
}

export const DEFAULT_PREFERENCES: StudyPreferences = {
  quietHoursStart: 22,
  quietHoursEnd: 8,
  maxDailyStudyHours: 3,
  preferredBlockMinutes: 90,
  bufferMinutes: 15,
}

/** How many days past-due an assignment can still be scheduled for (catch-up). */
export const CATCH_UP_WINDOW_DAYS = 3

export type ProposedBlock = {
  title: string            // "Study block N of T"
  start_time_iso: string   // ISO 8601 UTC
  end_time_iso: string     // ISO 8601 UTC
  description: string      // e.g. "90 min study block (due Mon Jan 20 2025)"
}

// ── helpers ──────────────────────────────────────────────────────────────────

function isHourInQuiet(hour: number, prefs: StudyPreferences): boolean {
  if (prefs.quietHoursStart > prefs.quietHoursEnd) {
    // quiet window spans midnight (e.g. 22 → 8)
    return hour >= prefs.quietHoursStart || hour < prefs.quietHoursEnd
  }
  // quiet window within a single day (e.g. 1 → 5)
  return hour >= prefs.quietHoursStart && hour < prefs.quietHoursEnd
}

/** Get the local hour for a UTC Date given a timezone offset in minutes.
 *  offsetMinutes is the same sign as Date.getTimezoneOffset() — positive = west of UTC.
 *  e.g. US Eastern (UTC-5) = 300, UTC+2 = -120. */
function getLocalHour(utcDate: Date, offsetMinutes: number): number {
  const localMs = utcDate.getTime() - offsetMinutes * 60 * 1000
  const localDate = new Date(localMs)
  return localDate.getUTCHours()
}

function slotOverlapsQuietHours(
  slotStart: Date,
  slotEnd: Date,
  prefs: StudyPreferences,
  offsetMinutes: number,
): boolean {
  return (
    isHourInQuiet(getLocalHour(slotStart, offsetMinutes), prefs) ||
    isHourInQuiet(getLocalHour(slotEnd, offsetMinutes), prefs)
  )
}

/** "YYYY-MM-DD" for the user's local calendar day, not UTC's. */
function localDateKey(at: Date, offsetMinutes: number): string {
  return new Date(at.getTime() - offsetMinutes * 60 * 1000).toISOString().slice(0, 10)
}

/**
 * Round up to the next clean clock boundary in the user's local time.
 *
 * The walk started at `now + 1h` and every later block inherited that offset,
 * so a plan begun at 6:59 PM produced sessions at 7:59 PM, 8:14 AM, 9:59 AM.
 * The times were valid and looked careless.
 */
function snapUpToBoundary(at: Date, offsetMinutes: number, stepMinutes: number): Date {
  const localMs = at.getTime() - offsetMinutes * 60 * 1000
  const stepMs = stepMinutes * 60 * 1000
  const snappedLocal = Math.ceil(localMs / stepMs) * stepMs
  return new Date(snappedLocal + offsetMinutes * 60 * 1000)
}

/**
 * Split total minutes into evenly-sized blocks on a 15-minute grid.
 *
 * The old walk took `min(preferredBlockMinutes, remaining)` each pass, which is
 * greedy: 6.5 hours became 90+90+90+90+30 and 2 hours became 90+30. That
 * trailing runt is the "(5 of 5)" 30-minute session — long enough to occupy a
 * slot, too short to be worth sitting down for. Sizing up front gives
 * 2h → 60+60 and 6.5h → 90+75+75+75+75.
 */
export function planBlockSizes(totalMinutes: number, preferredBlockMinutes: number): number[] {
  const GRAIN = 15
  if (totalMinutes < GRAIN) return []
  const preferred = Math.max(GRAIN, preferredBlockMinutes)
  const count = Math.max(1, Math.ceil(totalMinutes / preferred))

  const base = Math.max(GRAIN, Math.floor(totalMinutes / count / GRAIN) * GRAIN)
  const sizes = Array.from({ length: count }, () => base)

  // Hand the rounding loss back in whole grain units, earliest blocks first,
  // so the total is exact and no block ends up stranded below the grain.
  let leftover = totalMinutes - base * count
  for (let i = 0; leftover >= GRAIN; i = (i + 1) % count) {
    sizes[i] += GRAIN
    leftover -= GRAIN
  }
  return sizes
}

type BusyInterval = { start: number; end: number }

/**
 * Buffer-pad, sort and merge the existing events once, so the walk below can
 * binary-search them instead of re-parsing and rescanning every event on each
 * 15-minute step (O(steps × events) became O(events log events + steps log events)).
 * Each event is widened by the buffer, so a block that merely abuts a meeting
 * counts as a collision and the walk keeps looking.
 */
function buildBusyIntervals(
  existingEvents: Array<{ start_time: string; end_time: string }>,
  bufferMs: number,
): BusyInterval[] {
  const spans: BusyInterval[] = []
  for (const ev of existingEvents) {
    const start = new Date(ev.start_time).getTime() - bufferMs
    const end = new Date(ev.end_time).getTime() + bufferMs
    if (Number.isFinite(start) && Number.isFinite(end)) spans.push({ start, end })
  }
  spans.sort((a, b) => a.start - b.start)

  const merged: BusyInterval[] = []
  for (const span of spans) {
    const last = merged[merged.length - 1]
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
    else merged.push({ ...span })
  }
  return merged
}

/** First merged interval the slot [slotStart, slotEnd) collides with, if any. */
function firstOverlap(busy: BusyInterval[], slotStart: number, slotEnd: number): BusyInterval | null {
  // Merged intervals are disjoint and sorted, so their ends ascend too: find the
  // first one ending after the slot starts, then only it can be the earliest hit.
  let lo = 0
  let hi = busy.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (busy[mid].end > slotStart) hi = mid
    else lo = mid + 1
  }
  const candidate = busy[lo]
  return candidate && candidate.start < slotEnd ? candidate : null
}

// ── main export ──────────────────────────────────────────────────────────────

export function generateStudyBlocks(params: {
  dueDate: Date
  estimatedHours: number
  existingEvents: Array<{ start_time: string; end_time: string }>
  preferences: StudyPreferences
  now?: Date
  /** Timezone offset in minutes (same sign as Date.getTimezoneOffset()).
   *  e.g. US Eastern = 300, US Central = 360. Defaults to 0 (UTC). */
  timezoneOffsetMinutes?: number
}): ProposedBlock[] {
  const { dueDate, estimatedHours, existingEvents, preferences } = params
  const now = params.now ?? new Date()
  const offsetMinutes = params.timezoneOffsetMinutes ?? 0

  const totalMinutes = Math.round(estimatedHours * 60)
  const maxDailyMinutes = preferences.maxDailyStudyHours * 60
  const STEP_MS = 15 * 60 * 1000 // 15-minute increment
  const bufferMs = Math.max(0, preferences.bufferMinutes ?? 0) * 60 * 1000

  // Overdue → catch-up mode: the due-date-anchored window is in the past, so
  // schedule promptly (15 min lead) across the next CATCH_UP_WINDOW_DAYS.
  const catchUp = dueDate.getTime() <= now.getTime()

  // Latest a block may end: 2 h before the deadline (catch-up: window end)
  const deadline = catchUp
    ? new Date(now.getTime() + CATCH_UP_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    : new Date(dueDate.getTime() - 2 * 60 * 60 * 1000)

  // Earliest slot start: max(now + 1h, dueDate - 48h) (catch-up: now + 15 min)
  const scheduleStart = catchUp
    ? new Date(now.getTime() + 15 * 60 * 1000)
    : new Date(
        Math.max(
          now.getTime() + 60 * 60 * 1000,
          dueDate.getTime() - 48 * 60 * 60 * 1000,
        ),
      )

  const busy = buildBusyIntervals(existingEvents, bufferMs)
  const dailyLoad: Record<string, number> = {}
  const blocks: Array<Omit<ProposedBlock, 'title'>> = []
  let scheduledMinutes = 0
  // Begin on a clean local boundary so sessions read as deliberate times.
  let cursor = snapUpToBoundary(scheduleStart, offsetMinutes, 15)

  // Sizes are decided up front rather than greedily per pass, so the last block
  // is never a leftover sliver.
  const plannedSizes = planBlockSizes(totalMinutes, preferences.preferredBlockMinutes)
  let sizeIndex = 0

  while (cursor < deadline && scheduledMinutes < totalMinutes) {
    const blockSize = plannedSizes[sizeIndex]
    if (blockSize === undefined || blockSize < 15) break // nothing useful left to place

    const slotEnd = new Date(cursor.getTime() + blockSize * 60 * 1000)

    if (slotEnd > deadline) {
      cursor = new Date(cursor.getTime() + STEP_MS)
      continue
    }

    if (slotOverlapsQuietHours(cursor, slotEnd, preferences, offsetMinutes)) {
      cursor = new Date(cursor.getTime() + STEP_MS)
      continue
    }

    const blocker = firstOverlap(busy, cursor.getTime(), slotEnd.getTime())
    if (blocker) {
      // Every 15-minute step before the blocker's end still collides with it, so
      // jump to the first step on the same grid that clears it.
      const steps = Math.max(1, Math.ceil((blocker.end - cursor.getTime()) / STEP_MS))
      cursor = new Date(cursor.getTime() + steps * STEP_MS)
      continue
    }

    // The cap is about the user's day, so the key must be their local date.
    // Using the UTC date leaked load across evenings: for a US user a 8:14 PM
    // block is already tomorrow in UTC, so a "3 hours a day" cap happily put
    // 4.5 hours on one Saturday — two morning blocks plus an evening one that
    // was counted against Sunday.
    const dayKey = localDateKey(cursor, offsetMinutes)
    const dayUsed = dailyLoad[dayKey] ?? 0
    if (dayUsed + blockSize > maxDailyMinutes) {
      cursor = new Date(cursor.getTime() + STEP_MS)
      continue
    }

    // Accept slot
    blocks.push({
      start_time_iso: cursor.toISOString(),
      end_time_iso: slotEnd.toISOString(),
      description: catchUp
        ? `${blockSize} min catch-up study block (was due ${dueDate.toDateString()})`
        : `${blockSize} min study block (due ${dueDate.toDateString()})`,
    })
    dailyLoad[dayKey] = dayUsed + blockSize
    scheduledMinutes += blockSize
    sizeIndex += 1
    // Advance past the accepted block *plus* the buffer, then back onto a clean
    // boundary, so the second session is not offset by the first one's odd end.
    cursor = snapUpToBoundary(new Date(slotEnd.getTime() + bufferMs), offsetMinutes, 15)
  }

  // Final pass: set titles now that total count is known
  const total = blocks.length
  return blocks.map((b, i) => ({
    ...b,
    title: `Study block ${i + 1} of ${total}`,
  }))
}
