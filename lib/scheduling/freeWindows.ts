/**
 * Free-window discovery for assistant auto-scheduling. When a user doesn't
 * know when to do something ("I'm not sure, fit my schedule"), the schedule
 * route injects these windows into the LLM context so it proposes concrete
 * times instead of asking for dates. Pure: no I/O, injected `now`.
 */

import { wallInstant } from './bookingWindow'

export type BusySpan = {
  start_time: string
  end_time: string
  all_day?: boolean | null
}

export type FreeWindow = {
  start: string
  end: string
  minutes: number
  display: string
}

export type FreeWindowOptions = {
  timezone: string
  now?: Date
  /** Days ahead to scan, including today. */
  daysAhead?: number
  /** Local hour the schedulable day opens (default 9). */
  dayStartHour?: number
  /** Local hour the schedulable day closes (default 21). */
  dayEndHour?: number
  /** Ignore gaps shorter than this (default 45 minutes). */
  minMinutes?: number
  maxWindows?: number
  /**
   * Breathing room to leave on each side of an existing event, in minutes.
   *
   * This is the structural fix for back-to-back scheduling. The assistant used
   * to be handed windows that began the instant a meeting ended, so "9-10 then
   * 10-11" was a perfectly valid answer to the context it was given — no
   * prompt wording reliably prevents that, because the model is choosing from
   * legal space. Padding busy spans here removes the adjacent times from the
   * window set entirely, so a back-to-back proposal is no longer expressible.
   *
   * Defaults to 0 so existing callers are unaffected; the assistant route
   * passes the user's `buffer_minutes` preference. The enterprise booking path
   * deliberately does not — it applies its own buffer_before/buffer_after and
   * would otherwise double-count.
   */
  bufferMinutes?: number
}

export function timezoneOffsetMinutes(timezone: string, at: Date): number {
  try {
    const zoned = new Date(at.toLocaleString('en-US', { timeZone: timezone }))
    const utc = new Date(at.toLocaleString('en-US', { timeZone: 'UTC' }))
    return Math.round((utc.getTime() - zoned.getTime()) / 60_000)
  } catch {
    return 0
  }
}

/** Milliseconds since epoch of `hour:00` local time in `timezone`, `dayOffset` days after `now`'s local date. */
export function localHourInstant(now: Date, timezone: string, dayOffset: number, hour: number): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const year = Number(parts.find((part) => part.type === 'year')?.value)
  const month = Number(parts.find((part) => part.type === 'month')?.value)
  const day = Number(parts.find((part) => part.type === 'day')?.value)
  const naive = Date.UTC(year, month - 1, day + dayOffset, hour, 0, 0, 0)
  if (hour === 27) return wallInstant(new Date(naive).toISOString().slice(0, 10), '03:00', timezone)
  // Resolve the offset at (approximately) the target instant so DST shifts on
  // later days do not skew every window by an hour.
  const offset = timezoneOffsetMinutes(timezone, new Date(naive))
  return naive + offset * 60_000
}

export function displayLabel(startMs: number, endMs: number, timezone: string): string {
  const day = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric',
  }).format(new Date(startMs))
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit',
  })
  return `${day} ${time.format(new Date(startMs))} – ${time.format(new Date(endMs))}`
}

/**
 * Clip windows to [rangeStart, rangeEnd), recomputing minutes and display, and
 * drop any remainder shorter than `minMinutes`. Callers whose busy-event read
 * covers only that range use this so overnight working hours (day_end > 24)
 * never advertise time whose events were not checked.
 */
export function clipFreeWindows(
  windows: FreeWindow[],
  range: { start: Date; end: Date },
  timezone: string,
  minMinutes = 45,
): FreeWindow[] {
  const lower = range.start.getTime()
  const upper = range.end.getTime()
  const clipped: FreeWindow[] = []
  for (const window of windows) {
    const originalStart = Date.parse(window.start)
    const originalEnd = Date.parse(window.end)
    const start = Math.max(originalStart, lower)
    const end = Math.min(originalEnd, upper)
    if (end - start < minMinutes * 60_000) continue
    if (start === originalStart && end === originalEnd) {
      clipped.push(window)
      continue
    }
    clipped.push({
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      minutes: Math.round((end - start) / 60_000),
      display: displayLabel(start, end, timezone),
    })
  }
  return clipped
}

export function findFreeWindows(events: BusySpan[], options: FreeWindowOptions): FreeWindow[] {
  const {
    timezone,
    now = new Date(),
    daysAhead = 7,
    dayStartHour = 9,
    dayEndHour = 21,
    minMinutes = 45,
    maxWindows = 21,
    bufferMinutes = 0,
  } = options

  const bufferMs = Math.max(0, bufferMinutes) * 60_000

  // All-day entries (holidays, birthdays) do not consume schedulable time.
  // Each remaining span is widened by the buffer on both sides before gaps are
  // measured, so the gaps that come out already have breathing room built in.
  const busy = events
    .filter((event) => !event.all_day)
    .map((event) => ({
      start: new Date(event.start_time).getTime(),
      end: new Date(event.end_time).getTime(),
    }))
    .filter((span) => Number.isFinite(span.start) && Number.isFinite(span.end) && span.end > span.start)
    .map((span) => ({ start: span.start - bufferMs, end: span.end + bufferMs }))
    .sort((left, right) => left.start - right.start || left.end - right.end)

  const windows: FreeWindow[] = []
  const nowMs = now.getTime()

  for (let day = 0; day < daysAhead && windows.length < maxWindows; day++) {
    const opens = localHourInstant(now, timezone, day, dayStartHour)
    const closes = localHourInstant(now, timezone, day, dayEndHour)
    if (closes <= nowMs) continue

    let cursor = Math.max(opens, nowMs)
    // Round an in-progress day up to the next quarter hour.
    cursor = Math.ceil(cursor / 900_000) * 900_000

    for (const span of busy) {
      if (span.end <= cursor || span.start >= closes) continue
      if (span.start - cursor >= minMinutes * 60_000) {
        windows.push({
          start: new Date(cursor).toISOString(),
          end: new Date(span.start).toISOString(),
          minutes: Math.round((span.start - cursor) / 60_000),
          display: displayLabel(cursor, span.start, timezone),
        })
        if (windows.length >= maxWindows) return windows
      }
      cursor = Math.max(cursor, span.end)
    }

    if (closes - cursor >= minMinutes * 60_000) {
      windows.push({
        start: new Date(cursor).toISOString(),
        end: new Date(closes).toISOString(),
        minutes: Math.round((closes - cursor) / 60_000),
        display: displayLabel(cursor, closes, timezone),
      })
    }
  }

  return windows
}
