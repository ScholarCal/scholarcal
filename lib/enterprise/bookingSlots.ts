/**
 * Slot generation for the public /enterprise "book a call" page.
 *
 * ScholarCal sells scheduling, so the sales page runs on ScholarCal's own
 * availability engine rather than an embedded third-party widget: we take the
 * host's real busy spans, reuse `findFreeWindows` (the same function the
 * assistant uses to auto-schedule), and slice the resulting windows into
 * fixed-length call slots.
 *
 * Pure — no I/O, injected `now` — so it is directly testable.
 */

import { findFreeWindows, type BusySpan } from '@/lib/scheduling/freeWindows'

export type CallSlot = {
  /** ISO instant the call would start. */
  start: string
  /** ISO instant the call would end. */
  end: string
}

export type CallSlotOptions = {
  timezone: string
  now?: Date
  /** Length of the sales call. */
  durationMinutes?: number
  /** How far ahead to offer slots. */
  daysAhead?: number
  /** Business hours the call may be booked within, in `timezone`. */
  dayStartHour?: number
  dayEndHour?: number
  /** Don't offer anything sooner than this many hours from now. */
  leadTimeHours?: number
  /** Cap on how many slots to return in total. */
  maxSlots?: number
  /**
   * Cap per day. Without this a global cap fills the first day completely and
   * truncates the rest — a 9-to-5 day holds 16 half-hour slots, so a total cap
   * of 18 showed one full day plus two stray times and hid the next fortnight.
   */
  maxPerDay?: number
  /** Slots already requested by someone else. */
  takenStarts?: string[]
}

/**
 * Slots already requested are excluded, so two prospects can't be shown the
 * same time. Slot starts are aligned to the free window's own start, then
 * stepped by the call duration.
 */
export function buildCallSlots(busy: BusySpan[], options: CallSlotOptions): CallSlot[] {
  const {
    timezone,
    now = new Date(),
    durationMinutes = 30,
    daysAhead = 14,
    dayStartHour = 9,
    dayEndHour = 17,
    leadTimeHours = 12,
    maxSlots = 400,
    maxPerDay = 16,
    takenStarts = [],
  } = options

  if (durationMinutes <= 0) return []

  const windows = findFreeWindows(busy, {
    timezone,
    now,
    daysAhead,
    dayStartHour,
    dayEndHour,
    // A window is only useful if a whole call fits inside it.
    minMinutes: durationMinutes,
    maxWindows: 200,
  })

  const earliest = now.getTime() + leadTimeHours * 60 * 60 * 1000
  const taken = new Set(
    takenStarts
      .map((s) => {
        const t = new Date(s).getTime()
        return Number.isNaN(t) ? null : t
      })
      .filter((t): t is number => t !== null),
  )

  const slots: CallSlot[] = []
  const stepMs = durationMinutes * 60 * 1000
  // Per-day tally, keyed by the local calendar date, so the cap spreads across
  // the horizon instead of being consumed by whichever day comes first.
  const perDay = new Map<string, number>()
  const dayKey = (t: number) =>
    new Date(t).toLocaleDateString('en-CA', { timeZone: timezone })

  for (const w of windows) {
    const windowStart = new Date(w.start).getTime()
    const windowEnd = new Date(w.end).getTime()
    if (Number.isNaN(windowStart) || Number.isNaN(windowEnd)) continue

    for (let t = windowStart; t + stepMs <= windowEnd; t += stepMs) {
      if (t < earliest) continue
      if (taken.has(t)) continue

      const key = dayKey(t)
      const used = perDay.get(key) ?? 0
      if (used >= maxPerDay) continue

      perDay.set(key, used + 1)
      slots.push({
        start: new Date(t).toISOString(),
        end: new Date(t + stepMs).toISOString(),
      })
      if (slots.length >= maxSlots) return slots
    }
  }

  return slots
}
