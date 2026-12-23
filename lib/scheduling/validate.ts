import { addMinutes, isBefore } from 'date-fns'
import { scheduleIntentSchema, type ScheduleIntent } from './schema'
import { getTimezoneOffsetString } from '@/lib/utils/timezone'

export function addCalendarDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export function parseScheduleIntent(payload: unknown): ScheduleIntent {
  return scheduleIntentSchema.parse(payload)
}

/**
 * Longest span still read as "this evening running into tomorrow".
 *
 * Twelve hours covers the real cases — a 9pm call ending at midnight, a shift
 * from 10pm to 6am, a party from 8pm to 4am — while leaving a same-day reversal
 * like 11:00 to 10:00, which would imply 23 hours, to be caught as the mistake
 * it almost certainly is.
 */
export const MAX_OVERNIGHT_MINUTES = 12 * 60

export function clockToMinutes(clock: string): number {
  const [hours, minutes] = clock.split(':').map(Number)
  return (hours || 0) * 60 + (minutes || 0)
}

/** True when `end` is best understood as falling on the following day. */
export function crossesMidnight(startClock: string, endClock: string): boolean {
  const start = clockToMinutes(startClock)
  const end = clockToMinutes(endClock)
  if (end > start) return false
  const overnightMinutes = 24 * 60 - start + end
  return overnightMinutes > 0 && overnightMinutes <= MAX_OVERNIGHT_MINUTES
}

/**
 * Validate and convert intent times to proper UTC Date objects.
 *
 * @param intent - The schedule intent with date + start_time + end_time
 * @param timezone - IANA timezone string (e.g. "America/New_York"). When provided,
 *   the intent times are interpreted as local times in that timezone and converted
 *   to UTC. Without this, times are interpreted as UTC (server-local on Vercel).
 */
export function validateIntentTimes(intent: ScheduleIntent, timezone?: string) {
  if (intent.action !== 'create') throw new Error('Only create intents contain a complete date and time')
  // Keep backward compatibility with the original 00:00–00:00 intent shape,
  // while storing the canonical exclusive next-midnight interval. Clock times
  // are optional on the intent when all_day is true.
  const startClock = intent.event.start_time ?? '00:00'
  const endClock = intent.event.end_time ?? '00:00'
  const finalDay = typeof intent.event.end_date === 'string' && intent.event.end_date.length > 0
    ? intent.event.end_date
    : null
  // For a multi-day range, `all_day` is the explicit semantic signal. This
  // preserves a legitimate timed range that happens to start/end at midnight.
  const isMultiDay = finalDay !== null && finalDay > intent.event.date
  const allDay = intent.event.all_day === true
    || (!isMultiDay && startClock === '00:00' && endClock === '00:00')

  // Resolve the calendar day + clock time that mark the end of the interval.
  // All-day events store an exclusive next-midnight end, so the inclusive final
  // day is advanced by one. Timed events end at their end clock time on the
  // final day (the start date when no end_date was supplied).
  const endCalendarDay = finalDay ?? intent.event.date
  let endDate: string
  let endTime: string
  if (allDay) {
    endDate = addCalendarDays(endCalendarDay, 1)
    endTime = '00:00'
  } else {
    // A timed event whose end clock is at or before its start clock, with no
    // explicit end_date, may run past midnight: "call Hanna at 9pm for 3 hours"
    // ends at 00:00, and pinning that to the start date put the end nine hours
    // *before* the start and threw "End time must be after start time".
    //
    // But a reversed range means the same thing on the clock, and 11:00 -> 10:00
    // is a mistake rather than a 23-hour event. The two are told apart by how
    // long the overnight reading would be: a real one is an evening running into
    // the small hours, so it stays short. Anything longer is treated as reversed
    // and still rejected below.
    //
    // Only applies when the caller gave no end_date. An explicit end_date is the
    // caller stating the day, and overriding it would turn an invalid range into
    // a silently different event.
    endDate = finalDay ?? (crossesMidnight(startClock, endClock)
      ? addCalendarDays(intent.event.date, 1)
      : intent.event.date)
    endTime = endClock
  }
  const startTime = allDay ? '00:00' : startClock

  let startStr: string
  let endStr: string

  if (timezone && timezone !== 'UTC') {
    // Append the timezone offset so JS Date interprets the time correctly
    const startOffset = getTimezoneOffsetString(intent.event.date, startTime, timezone)
    const endOffset = getTimezoneOffsetString(endDate, endTime, timezone)
    startStr = `${intent.event.date}T${startTime}:00${startOffset}`
    endStr = `${endDate}T${endTime}:00${endOffset}`
  } else {
    // No timezone → treat as UTC
    startStr = `${intent.event.date}T${startTime}:00Z`
    endStr = `${endDate}T${endTime}:00Z`
  }

  const start = new Date(startStr)
  const end = new Date(endStr)

  if (!isBefore(start, end)) {
    throw new Error('End time must be after start time')
  }

  const minimum = addMinutes(start, allDay ? 24 * 60 : 1)
  if (isBefore(end, minimum)) {
    throw new Error('Minimum event duration is 1 minute')
  }

  return { start, end }
}
