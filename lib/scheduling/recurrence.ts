const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const
type DayCode = typeof DAY_CODES[number]

/** One calendar day being tested against a rule, relative to the series' first day. */
type OccurrenceCandidate = {
  first: Date
  cursor: Date
  rule: CoreRecurrenceRule
}

/**
 * How one frequency decides whether a day belongs to the series. Supporting a
 * new frequency means adding an entry to FREQUENCY_STRATEGIES, not editing the
 * expansion loop.
 */
type FrequencyStrategy = {
  /** Furthest the day-by-day scan may run past the first date. */
  maxScanDays: number
  /**
   * Whether a rule of this frequency may leave out COUNT and UNTIL and repeat
   * with no end ("every year", the way a birthday does).
   */
  allowsOpenEnded: boolean
  matches(candidate: OccurrenceCandidate): boolean
}

function daysBetween(first: Date, cursor: Date): number {
  return Math.round((cursor.getTime() - first.getTime()) / 86_400_000)
}

const TEN_YEARS_OF_DAYS = 3660
const ONE_HUNDRED_YEARS_OF_DAYS = 36_600

const FREQUENCY_STRATEGIES = {
  DAILY: {
    maxScanDays: TEN_YEARS_OF_DAYS,
    allowsOpenEnded: false,
    matches: ({ first, cursor, rule }) => daysBetween(first, cursor) % rule.interval === 0,
  },
  WEEKLY: {
    maxScanDays: TEN_YEARS_OF_DAYS,
    allowsOpenEnded: false,
    matches: ({ first, cursor, rule }) =>
      Math.floor(daysBetween(first, cursor) / 7) % rule.interval === 0
      && (rule.byDay.length > 0
        ? rule.byDay.includes(DAY_CODES[cursor.getUTCDay()])
        : cursor.getUTCDay() === first.getUTCDay()),
  },
  MONTHLY: {
    maxScanDays: TEN_YEARS_OF_DAYS,
    allowsOpenEnded: false,
    matches: ({ first, cursor, rule }) => {
      const monthDiff = (cursor.getUTCFullYear() - first.getUTCFullYear()) * 12
        + cursor.getUTCMonth() - first.getUTCMonth()
      return monthDiff % rule.interval === 0 && cursor.getUTCDate() === first.getUTCDate()
    },
  },
  // Same month and day each year. A Feb 29 series therefore lands on leap
  // years only, which is also what Google and Outlook do with the same rule.
  YEARLY: {
    maxScanDays: ONE_HUNDRED_YEARS_OF_DAYS,
    allowsOpenEnded: true,
    matches: ({ first, cursor, rule }) =>
      (cursor.getUTCFullYear() - first.getUTCFullYear()) % rule.interval === 0
      && cursor.getUTCMonth() === first.getUTCMonth()
      && cursor.getUTCDate() === first.getUTCDate(),
  },
} satisfies Record<string, FrequencyStrategy>

export type RecurrenceFrequency = keyof typeof FREQUENCY_STRATEGIES

function isRecurrenceFrequency(value: string | undefined): value is RecurrenceFrequency {
  return value != null && Object.prototype.hasOwnProperty.call(FREQUENCY_STRATEGIES, value)
}

/** Split an RRULE (with or without the RRULE: prefix) into upper-cased fields. */
export function parseRRuleFields(value: string): Map<string, string> {
  const raw = value.trim().replace(/^RRULE:/i, '')
  return new Map(raw.split(';').map((part) => {
    const [key, ...rest] = part.split('=')
    return [(key ?? '').trim().toUpperCase(), rest.join('=').trim().toUpperCase()]
  }))
}

export type CoreRecurrenceRule = {
  frequency: RecurrenceFrequency
  interval: number
  byDay: DayCode[]
  count: number | null
  until: string | null
}

function normalizeUntil(value: string | undefined): string | null {
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const compact = value.match(/^(\d{4})(\d{2})(\d{2})(?:T.*)?$/)
  return compact ? `${compact[1]}-${compact[2]}-${compact[3]}` : null
}

export function parseCoreRRule(value: string): CoreRecurrenceRule {
  const fields = parseRRuleFields(value)
  const frequency = fields.get('FREQ')
  if (!isRecurrenceFrequency(frequency)) {
    throw new Error('Recurrence must use DAILY, WEEKLY, MONTHLY, or YEARLY frequency')
  }
  const interval = Number(fields.get('INTERVAL') ?? '1')
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) throw new Error('Invalid recurrence interval')
  const countValue = fields.get('COUNT')
  const count = countValue == null ? null : Number(countValue)
  if (count != null && (!Number.isInteger(count) || count < 1 || count > 366)) throw new Error('Invalid recurrence count')
  const byDay = (fields.get('BYDAY') ?? '').split(',').filter(Boolean) as DayCode[]
  if (byDay.some((day) => !DAY_CODES.includes(day))) throw new Error('Invalid recurrence weekday')
  const until = normalizeUntil(fields.get('UNTIL'))
  if (fields.has('UNTIL') && !until) throw new Error('Invalid recurrence end date')
  const strategy: FrequencyStrategy = FREQUENCY_STRATEGIES[frequency]
  if (!count && !until && !strategy.allowsOpenEnded) throw new Error('Recurring events require COUNT or UNTIL')
  return { frequency, interval, byDay, count, until }
}

/** A rule with neither COUNT nor UNTIL: it repeats until the series is removed. */
export function isOpenEndedRule(rule: CoreRecurrenceRule): boolean {
  return rule.count == null && rule.until == null
}

/** Same check from the stored text. Text that is not a valid rule is not open-ended. */
export function isOpenEndedRecurrence(recurrenceRule: string | null | undefined): boolean {
  if (!recurrenceRule) return false
  try {
    return isOpenEndedRule(parseCoreRRule(recurrenceRule))
  } catch {
    return false
  }
}

function dateAtNoonUtc(value: string): Date {
  const date = new Date(`${value}T12:00:00Z`)
  if (Number.isNaN(date.getTime())) throw new Error('Invalid recurrence date')
  return date
}

function dateString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/**
 * The instant at which the clocks in `timezone` show `date` at `time`.
 *
 * The offset has to be the one in force at that instant. Reading it at the
 * clock time taken as UTC is wrong for the hours around a clock change: in New
 * York on a spring-forward day, 6:30 and 7:30 would both come out as 11:30 UTC.
 * A time the clocks skip moves forward by the gap, and a time they show twice
 * is the first of the two.
 */
function localIso(date: string, time: string, timezone: string): string {
  if (timezone === 'UTC') return new Date(`${date}T${time}:00Z`).toISOString()
  const wallMs = Date.parse(`${date}T${time}:00Z`)
  if (!Number.isFinite(wallMs)) return new Date(Number.NaN).toISOString()
  const dayMs = 24 * 60 * 60 * 1000
  // A day either side is past any clock change near this time.
  const offsetBefore = offsetMsAt(wallMs - dayMs, timezone)
  const offsetAfter = offsetMsAt(wallMs + dayMs, timezone)
  const showsWallTime = (ms: number) => {
    const local = localDateAndMinute(new Date(ms), timezone)
    return local.date === date && local.time === time
  }
  const matches = [wallMs - offsetBefore, wallMs - offsetAfter].filter(showsWallTime).sort((a, b) => a - b)
  return new Date(matches[0] ?? wallMs - offsetBefore).toISOString()
}

/** Minutes since midnight of an "HH:mm" clock time. */
function clockMinutes(time: string): number {
  const [hours, minutes] = time.split(':')
  return Number(hours) * 60 + Number(minutes ?? 0)
}

/** How far the clocks in `timezone` are ahead of UTC at an instant, in ms. */
function offsetMsAt(ms: number, timezone: string): number {
  const minuteMs = ms - (((ms % 60_000) + 60_000) % 60_000)
  const local = localDateAndMinute(new Date(minuteMs), timezone)
  return Date.parse(`${local.date}T${local.time}:00Z`) - minuteMs
}

export type RecurrenceOccurrence = {
  date: string
  start_time: string
  end_time: string
  all_day: boolean
}

/**
 * The occurrences to store for a series.
 *
 * An open-ended series (see isOpenEndedRule) stores only its first occurrence;
 * the later ones are worked out for whatever dates are being viewed by
 * projectOpenEndedSeries, so "every year" never runs out of stored rows.
 */
export function expandCoreRecurrence(input: {
  firstDate: string
  startTime: string
  endTime: string
  timezone: string
  allDay: boolean
  recurrenceRule: string
  maxOccurrences?: number
}): RecurrenceOccurrence[] {
  const rule = parseCoreRRule(input.recurrenceRule)
  const first = dateAtNoonUtc(input.firstDate)
  const hardLimit = isOpenEndedRule(rule) ? 1 : Math.min(input.maxOccurrences ?? 366, 366)
  const untilDate = rule.until ? dateAtNoonUtc(rule.until) : null
  const occurrences: RecurrenceOccurrence[] = []
  const strategy: FrequencyStrategy = FREQUENCY_STRATEGIES[rule.frequency]
  const cursor = new Date(first)

  for (let scanned = 0; scanned < strategy.maxScanDays && occurrences.length < hardLimit; scanned += 1) {
    if (untilDate && cursor > untilDate) break

    if (strategy.matches({ first, cursor, rule })) {
      const date = dateString(cursor)
      const nextDateValue = new Date(cursor)
      nextDateValue.setUTCDate(nextDateValue.getUTCDate() + 1)
      const start = input.allDay ? localIso(date, '00:00', input.timezone) : localIso(date, input.startTime, input.timezone)
      let end = input.allDay
        ? localIso(dateString(nextDateValue), '00:00', input.timezone)
        : localIso(date, input.endTime, input.timezone)
      const startClock = localDateAndMinute(new Date(start), input.timezone).time
      if (!input.allDay && clockMinutes(startClock) !== clockMinutes(input.startTime)) {
        // The clocks skipped the start time that day, so it moved forward:
        // keep the length asked for rather than letting the end catch up.
        end = new Date(Date.parse(start) + (clockMinutes(input.endTime) - clockMinutes(input.startTime)) * 60_000).toISOString()
      }
      if (new Date(end) <= new Date(start)) throw new Error('End time must be after start time')
      occurrences.push({ date, start_time: start, end_time: end, all_day: input.allDay })
      if (rule.count && occurrences.length >= rule.count) break
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }

  if (occurrences.length === 0) throw new Error('Recurrence produced no occurrences')
  return occurrences
}

const localFormatters = new Map<string, Intl.DateTimeFormat>()

function localDateAndMinute(instant: Date, timezone: string): { date: string; time: string } {
  let formatter = localFormatters.get(timezone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    localFormatters.set(timezone, formatter)
  }
  const parts = formatter.formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '00'
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

/**
 * Expand a recurrence anchored at exact instants (the public API's shape)
 * rather than at local date + clock strings (the assistant's shape).
 *
 * The anchor's local wall-clock time is kept on every occurrence date in
 * `timezone` (so a 7pm block stays 7pm across DST), and each occurrence keeps
 * the anchor's duration — which also lets a series cross midnight
 * (23:00–01:00), something expandCoreRecurrence's same-day end clock cannot.
 */
export function expandRecurrenceFromInstants(input: {
  start: string
  end: string
  timezone: string
  recurrenceRule: string
  maxOccurrences?: number
}): Array<{ start_time: string; end_time: string }> {
  const startMs = Date.parse(input.start)
  const endMs = Date.parse(input.end)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new Error('End time must be after start time')
  }
  const durationMs = endMs - startMs
  const anchor = localDateAndMinute(new Date(startMs), input.timezone)
  // localDateAndMinute keeps HH:mm only; carry the anchor's seconds and
  // milliseconds so every occurrence (including the first) starts at the
  // supplied instant's wall-clock time, not up to 59.999s early. Zone
  // offsets are whole minutes, so the UTC sub-minute part is the local one.
  const subMinuteMs = ((startMs % 60_000) + 60_000) % 60_000
  // Dates only: a fixed midday window cannot be rejected as end <= start.
  const dates = expandCoreRecurrence({
    firstDate: anchor.date,
    startTime: '12:00',
    endTime: '13:00',
    timezone: input.timezone,
    allDay: false,
    recurrenceRule: input.recurrenceRule,
    maxOccurrences: input.maxOccurrences,
  })
  return dates.map(({ date }) => {
    // The first date keeps the supplied instant itself: a clock time shown twice
    // that day (when the clocks go back) would otherwise resolve to the first.
    const startAt = date === anchor.date
      ? startMs
      : Date.parse(localIso(date, anchor.time, input.timezone)) + subMinuteMs
    return { start_time: new Date(startAt).toISOString(), end_time: new Date(startAt + durationMs).toISOString() }
  })
}

function addDays(date: string, days: number): string {
  const value = dateAtNoonUtc(date)
  value.setUTCDate(value.getUTCDate() + days)
  return dateString(value)
}

/**
 * The later occurrences of an open-ended series that overlap a viewing window.
 *
 * The stored first occurrence is not returned (it is already a row). Each
 * occurrence keeps the first one's local wall-clock time in `timezone`; an
 * all-day occurrence runs local midnight to the next local midnight. A bounded
 * rule returns nothing, because its occurrences are all stored.
 */
export function projectOpenEndedSeries(input: {
  start: string
  end: string
  allDay: boolean
  timezone: string
  recurrenceRule: string
  windowStart: string
  windowEnd: string
}): Array<{ date: string; start_time: string; end_time: string }> {
  const rule = parseCoreRRule(input.recurrenceRule)
  if (!isOpenEndedRule(rule)) return []
  const startMs = Date.parse(input.start)
  const endMs = Date.parse(input.end)
  const windowStartMs = Date.parse(input.windowStart)
  const windowEndMs = Date.parse(input.windowEnd)
  if (![startMs, endMs, windowStartMs, windowEndMs].every(Number.isFinite)) return []
  if (endMs <= startMs || windowEndMs <= windowStartMs) return []

  const durationMs = endMs - startMs
  const anchor = localDateAndMinute(new Date(startMs), input.timezone)
  const subMinuteMs = ((startMs % 60_000) + 60_000) % 60_000
  const first = dateAtNoonUtc(anchor.date)
  const strategy: FrequencyStrategy = FREQUENCY_STRATEGIES[rule.frequency]
  // An all-day event is stored as whole local days (a trip can cover several);
  // every occurrence covers the same number of days as the first.
  const allDaySpanDays = Math.max(1, daysBetween(first, dateAtNoonUtc(localDateAndMinute(new Date(endMs), input.timezone).date)))

  // One day of slack each side: the window is in instants, the scan in local dates.
  const windowFirstDate = addDays(localDateAndMinute(new Date(windowStartMs - durationMs), input.timezone).date, -1)
  const windowLastDate = addDays(localDateAndMinute(new Date(windowEndMs), input.timezone).date, 1)
  const scanFrom = windowFirstDate > anchor.date ? windowFirstDate : addDays(anchor.date, 1)

  const occurrences: Array<{ date: string; start_time: string; end_time: string }> = []
  const cursor = dateAtNoonUtc(scanFrom)
  const last = dateAtNoonUtc(windowLastDate)
  for (let scanned = 0; scanned < strategy.maxScanDays && cursor <= last; scanned += 1) {
    if (strategy.matches({ first, cursor, rule })) {
      const date = dateString(cursor)
      const startAt = input.allDay
        ? Date.parse(localIso(date, '00:00', input.timezone))
        : Date.parse(localIso(date, anchor.time, input.timezone)) + subMinuteMs
      const endAt = input.allDay
        ? Date.parse(localIso(addDays(date, allDaySpanDays), '00:00', input.timezone))
        : startAt + durationMs
      if (startAt <= windowEndMs && endAt >= windowStartMs) {
        occurrences.push({ date, start_time: new Date(startAt).toISOString(), end_time: new Date(endAt).toISOString() })
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return occurrences
}

/**
 * Move a local midnight by the number of local days between two other
 * instants, staying on local midnight.
 *
 * All-day events are whole local days, and a day is 23 or 25 hours long when
 * the clocks change, so a move measured in one year cannot be applied to
 * another year as elapsed time.
 */
export function shiftLocalMidnightByDays(input: {
  stored: string
  from: string
  to: string
  timezone: string
}): string {
  const localDate = (value: string) => localDateAndMinute(new Date(value), input.timezone).date
  const movedDays = daysBetween(dateAtNoonUtc(localDate(input.from)), dateAtNoonUtc(localDate(input.to)))
  return localIso(addDays(localDate(input.stored), movedDays), '00:00', input.timezone)
}

/**
 * The local midnight that ends the whole days a range touches, counted on from
 * `firstDay` (a local midnight).
 *
 * Making a timed event all-day keeps every day it was on: 10-11am is that one
 * day, and an end partway through a later day takes that day too. An end
 * exactly at a local midnight already closes the day before it.
 */
export function endOfWholeLocalDays(input: {
  firstDay: string
  start: string
  end: string
  timezone: string
}): string {
  const startDate = localDateAndMinute(new Date(input.start), input.timezone).date
  const endDate = localDateAndMinute(new Date(input.end), input.timezone).date
  const endsAtMidnight = Date.parse(input.end) === Date.parse(localIso(endDate, '00:00', input.timezone))
  const days = Math.max(1, daysBetween(dateAtNoonUtc(startDate), dateAtNoonUtc(endDate)) + (endsAtMidnight ? 0 : 1))
  const firstDate = localDateAndMinute(new Date(input.firstDay), input.timezone).date
  return localIso(addDays(firstDate, days), '00:00', input.timezone)
}

/** An instant's local date and clock time in `timezone`, counted as if they were UTC. */
function localWallClockMs(instant: string, timezone: string): number {
  const ms = Date.parse(instant)
  const local = localDateAndMinute(new Date(ms), timezone)
  return Date.parse(`${local.date}T${local.time}:00Z`) + (((ms % 60_000) + 60_000) % 60_000)
}

/**
 * Move an instant by the local wall-clock change between two other instants.
 *
 * A timed event moved from 10am on 1 March to 10am on 10 March stays at 10am
 * in every year. Moving by the elapsed time instead lands an hour off in a year
 * whose clocks change between the two dates when the edited year's did not.
 */
export function shiftLocalWallClock(input: {
  stored: string
  from: string
  to: string
  timezone: string
}): string {
  const movedMs = localWallClockMs(input.to, input.timezone) - localWallClockMs(input.from, input.timezone)
  const target = new Date(localWallClockMs(input.stored, input.timezone) + movedMs)
  const subMinuteMs = target.getUTCSeconds() * 1000 + target.getUTCMilliseconds()
  const local = target.toISOString()
  return new Date(Date.parse(localIso(local.slice(0, 10), local.slice(11, 16), input.timezone)) + subMinuteMs).toISOString()
}
