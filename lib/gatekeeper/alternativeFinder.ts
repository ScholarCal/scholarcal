/**
 * Alternative time finder — pure function.
 * Finds available time slots for meetings given existing events.
 */

type ExistingEvent = {
  start_time: string // ISO
  end_time: string   // ISO
}

export type TimeSlot = {
  start: string // ISO
  end: string   // ISO
}

import { wallInstant } from '../scheduling/bookingWindow'
import { zoneClock } from '../scheduling/solver'

export type FinderPreferences = {
  timezone?: string
  workingHoursStart?: number  // hour, default 9
  workingHoursEnd?: number    // hour, default 17
  excludeWeekends?: boolean   // default true
  maxResults?: number         // default 5
}

const DEFAULTS: Required<Omit<FinderPreferences, 'timezone'>> = {
  workingHoursStart: 9,
  workingHoursEnd: 17,
  excludeWeekends: true,
  maxResults: 5,
}

/**
 * Find available time slots for a meeting of given duration within a search window.
 */
export function findAlternativeTimes(
  events: ExistingEvent[],
  durationMinutes: number,
  searchWindow: { start: string; end: string },
  preferences?: FinderPreferences
): TimeSlot[] {
  const prefs = { ...DEFAULTS, ...preferences }
  const slots: TimeSlot[] = []

  const windowStart = new Date(searchWindow.start)
  const windowEnd = new Date(searchWindow.end)

  // Build sorted busy intervals
  const busy = events
    .map(e => ({
      start: new Date(e.start_time).getTime(),
      end: new Date(e.end_time).getTime(),
    }))
    .sort((a, b) => a.start - b.start)

  // Iterate day by day
  const cursor = new Date(windowStart)
  const zone = prefs.timezone && zoneClock(prefs.timezone)
  if (zone) cursor.setTime(Date.parse(zone.local(+windowStart).slice(0, 10)))
  else cursor.setHours(0, 0, 0, 0)
  // Include the previous evening when the search starts after midnight.
  if (prefs.workingHoursEnd > 24) {
    if (zone) cursor.setUTCDate(cursor.getUTCDate() - 1)
    else cursor.setDate(cursor.getDate() - 1)
  }
  const advance = () => zone ? cursor.setUTCDate(cursor.getUTCDate() + 1) : cursor.setDate(cursor.getDate() + 1)
  const boundary = (hour: number) => {
    if (!prefs.timezone) return new Date(cursor).setHours(hour, 0, 0, 0)
    const date = new Date(+cursor + (hour >= 24 ? 86400000 : 0)).toISOString().slice(0, 10)
    return wallInstant(date, String(hour % 24).padStart(2, '0') + ':00', prefs.timezone)
  }

  while ((zone ? boundary(0) : +cursor) < +windowEnd && slots.length < prefs.maxResults) {
    const dayOfWeek = zone ? cursor.getUTCDay() : cursor.getDay()

    // Skip weekends if configured
    if (prefs.excludeWeekends && (dayOfWeek === 0 || dayOfWeek === 6)) {
      advance()
      continue
    }

    // Working hours for this day
    const effectiveStart = Math.max(boundary(prefs.workingHoursStart), +windowStart)
    const effectiveEnd = Math.min(boundary(prefs.workingHoursEnd), +windowEnd)

    if (effectiveStart >= effectiveEnd) {
      advance()
      continue
    }

    // Find free slots in this day
    const dayBusy = busy.filter(b => b.end > effectiveStart && b.start < effectiveEnd)
    let slotCursor = effectiveStart

    for (const interval of dayBusy) {
      if (interval.start > slotCursor) {
        const gapMinutes = (interval.start - slotCursor) / 60000
        if (gapMinutes >= durationMinutes) {
          slots.push({
            start: new Date(slotCursor).toISOString(),
            end: new Date(slotCursor + durationMinutes * 60000).toISOString(),
          })
          if (slots.length >= prefs.maxResults) break
        }
      }
      slotCursor = Math.max(slotCursor, interval.end)
    }

    // Check remaining time after last event
    if (slots.length < prefs.maxResults && slotCursor < effectiveEnd) {
      const remaining = (effectiveEnd - slotCursor) / 60000
      if (remaining >= durationMinutes) {
        slots.push({
          start: new Date(slotCursor).toISOString(),
          end: new Date(slotCursor + durationMinutes * 60000).toISOString(),
        })
      }
    }

    advance()
  }

  return slots
}

/** Thin instance wrapper holding standing preferences across multiple find()
 *  calls in one negotiation, instead of re-passing the same preferences
 *  object at every call site. The search algorithm itself stays the pure,
 *  separately-tested findAlternativeTimes function above. */
export class AlternativeTimeFinder {
  constructor(private readonly preferences: FinderPreferences = {}) {}

  find(
    events: ExistingEvent[],
    durationMinutes: number,
    searchWindow: { start: string; end: string },
    override?: FinderPreferences,
  ): TimeSlot[] {
    return findAlternativeTimes(events, durationMinutes, searchWindow, { ...this.preferences, ...override })
  }
}
