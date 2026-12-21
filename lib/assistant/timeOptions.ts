/**
 * Concrete times the assistant can offer when a request has no start time.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-009. The owner should pick from a few
 * open times, not be asked to invent one. Pure: no I/O, injected `now`.
 */

import { wallInstant } from '@/lib/scheduling/bookingWindow'
import {
  localHourInstant,
  type FreeWindow,
} from '@/lib/scheduling/freeWindows'

export type TimeOption = {
  /** ISO instant. */
  start: string
  /** ISO instant. */
  end: string
  /** "Today", "Tomorrow", or "Wed, Nov 25". */
  day: string
  /** "6:30 PM". */
  time: string
  /** `${day} ${time}`: what a client shows and sends back when it is chosen. */
  label: string
}

/** The part of the calendar the owner's words point at. */
export type TimeFrame = {
  /** Days after today, or null when no day was named. */
  dayOffset: number | null
  fromHour: number
  toHour: number
  /** The owner's own word for it, for replies ("tonight"). */
  phrase: string
}

const MORNING = { fromHour: 6, toHour: 12 }
const AFTERNOON = { fromHour: 12, toHour: 17 }
export const NIGHT = { fromHour: 21, toHour: 27 }
const EVENING = { fromHour: 17, toHour: 24 }
const WHOLE_DAY = { fromHour: 0, toHour: 24 }

const FRAME_RULES: ReadonlyArray<{ pattern: RegExp; frame: TimeFrame }> = [
  { pattern: /\btomorrow\s+night\b/i, frame: { dayOffset: 1, ...NIGHT, phrase: 'tomorrow night' } },
  { pattern: /\btomorrow\s+evening\b/i, frame: { dayOffset: 1, ...EVENING, phrase: 'tomorrow evening' } },
  { pattern: /\btomorrow\s+morning\b/i, frame: { dayOffset: 1, ...MORNING, phrase: 'tomorrow morning' } },
  { pattern: /\btomorrow\s+afternoon\b/i, frame: { dayOffset: 1, ...AFTERNOON, phrase: 'tomorrow afternoon' } },
  { pattern: /\b(?:tonight|this\s+night)\b/i, frame: { dayOffset: 0, ...NIGHT, phrase: 'tonight' } },
  { pattern: /\bthis\s+evening\b/i, frame: { dayOffset: 0, ...EVENING, phrase: 'this evening' } },
  { pattern: /\bthis\s+morning\b/i, frame: { dayOffset: 0, ...MORNING, phrase: 'this morning' } },
  { pattern: /\bthis\s+afternoon\b/i, frame: { dayOffset: 0, ...AFTERNOON, phrase: 'this afternoon' } },
  { pattern: /\btomorrow\b/i, frame: { dayOffset: 1, ...WHOLE_DAY, phrase: 'tomorrow' } },
  { pattern: /\b(?:today|later)\b/i, frame: { dayOffset: 0, ...WHOLE_DAY, phrase: 'today' } },
  { pattern: /\bnight\b/i, frame: { dayOffset: null, ...NIGHT, phrase: 'at night' } },
  { pattern: /\bevening\b/i, frame: { dayOffset: null, ...EVENING, phrase: 'in the evening' } },
  { pattern: /\bmorning\b/i, frame: { dayOffset: null, ...MORNING, phrase: 'in the morning' } },
  { pattern: /\bafternoon\b/i, frame: { dayOffset: null, ...AFTERNOON, phrase: 'in the afternoon' } },
]

/** The first rule that matches wins, so the specific phrases are listed first. */
export function resolveRequestedTimeFrame(text: string): TimeFrame | null {
  return FRAME_RULES.find((rule) => rule.pattern.test(text))?.frame ?? null
}

/**
 * The frame for a request whose date is already known ("on the 23rd"): that
 * day, keeping any part of day the owner named. Null when the date is unusable.
 */
export function frameForDate(date: string, now: Date, timezone: string, spoken: TimeFrame | null): TimeFrame | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const target = Date.parse(`${date}T00:00:00Z`)
  const today = Date.parse(`${localDateKey(now.getTime(), timezone)}T00:00:00Z`)
  if (!Number.isFinite(target) || target < today) return null
  const hours = spoken ?? { ...WHOLE_DAY, phrase: 'that day' }
  return { dayOffset: Math.round((target - today) / DAY_MS), fromHour: hours.fromHour, toHour: hours.toHour, phrase: hours.phrase }
}

export type TimeOptionRequest = {
  windows: readonly FreeWindow[]
  timezone: string
  now: Date
  frame: TimeFrame | null
  /** The frame is a fixed date, so a full frame must not spill onto other days. */
  strictFrame?: boolean
  durationMinutes?: number
  count?: number
}

export type TimeOptionResult = {
  options: TimeOption[]
  /** False when the named frame was full and the options come from later. */
  frameSatisfied: boolean
}

/** How the offered times are chosen. Injected so the policy can change (AST-009). */
export interface TimeOptionStrategy {
  pick(request: TimeOptionRequest): TimeOptionResult
}

const DAY_MS = 86_400_000
const SLOT_STEP_MS = 30 * 60_000
const DEFAULT_DURATION_MINUTES = 60
const DEFAULT_COUNT = 3

function localDateKey(instant: number, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(instant))
}

function dayOffsetOf(instant: number, now: Date, timezone: string): number {
  const target = Date.parse(`${localDateKey(instant, timezone)}T00:00:00Z`)
  const today = Date.parse(`${localDateKey(now.getTime(), timezone)}T00:00:00Z`)
  return Math.round((target - today) / DAY_MS)
}

export function describeTimeOption(startMs: number, endMs: number, now: Date, timezone: string): TimeOption {
  const offset = dayOffsetOf(startMs, now, timezone)
  const day = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric',
  }).format(new Date(startMs))
  const time = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit',
  }).format(new Date(startMs))
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    day,
    time,
    label: `${day} ${time}`,
  }
}

type Candidate = { start: number; end: number; dayOffset: number }

/**
 * Offers times spread across the first day that has room, so the choices are
 * really different ("5:00, 6:30 or 8:00") and not three neighbouring slots.
 */
export class SpreadTimeOptionStrategy implements TimeOptionStrategy {
  pick(request: TimeOptionRequest): TimeOptionResult {
    const count = request.count ?? DEFAULT_COUNT
    const framed = this.select(this.candidates(request, request.frame), count)
    if (framed.length > 0 || !request.frame || request.strictFrame || request.frame.toHour === NIGHT.toHour) {
      return { options: this.describe(framed, request), frameSatisfied: true }
    }
    const fallback = this.select(this.candidates(request, null), count)
    return { options: this.describe(fallback, request), frameSatisfied: false }
  }

  private describe(candidates: Candidate[], request: TimeOptionRequest): TimeOption[] {
    return candidates.map((candidate) => describeTimeOption(candidate.start, candidate.end, request.now, request.timezone))
  }

  private candidates(request: TimeOptionRequest, frame: TimeFrame | null): Candidate[] {
    const durationMs = (request.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000
    const nowMs = request.now.getTime()
    const found: Candidate[] = []
    for (const window of request.windows) {
      let start = Math.max(Date.parse(window.start), nowMs)
      let end = Date.parse(window.end)
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue
      const dayOffset = frame?.toHour === NIGHT.toHour && frame.dayOffset !== null
        ? frame.dayOffset : dayOffsetOf(start, request.now, request.timezone)
      if (frame) {
        if (frame.dayOffset !== null && frame.dayOffset !== dayOffset) continue
        start = Math.max(start, localHourInstant(request.now, request.timezone, dayOffset, frame.fromHour))
        end = Math.min(end, localHourInstant(request.now, request.timezone, dayOffset, frame.toHour))
      }
      for (let slot = Math.ceil(start / SLOT_STEP_MS) * SLOT_STEP_MS; slot + durationMs <= end; slot += SLOT_STEP_MS) {
        found.push({ start: slot, end: slot + durationMs, dayOffset })
      }
    }
    return found.sort((left, right) => left.start - right.start)
  }

  private select(candidates: Candidate[], count: number): Candidate[] {
    if (candidates.length === 0 || count <= 0) return []
    const firstDay = candidates[0].dayOffset
    const sameDay = candidates.filter((candidate) => candidate.dayOffset === firstDay)
    const spread = this.spread(sameDay, count)
    if (spread.length >= count) return spread
    const later = candidates.filter((candidate) => candidate.dayOffset !== firstDay)
    return [...spread, ...this.spread(later, count - spread.length)]
  }

  private spread(candidates: Candidate[], count: number): Candidate[] {
    if (candidates.length <= count) return candidates
    if (count === 1) return [candidates[0]]
    const picked = new Set<number>()
    for (let index = 0; index < count; index += 1) {
      picked.add(Math.round((index * (candidates.length - 1)) / (count - 1)))
    }
    return [...picked].sort((left, right) => left - right).map((index) => candidates[index])
  }
}

function localClockInstant(date: string, clock: string, timezone: string): number {
  const dateMatch = date.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const clockMatch = clock.match(/^([01]?\d|2[0-3]):([0-5]\d)$/)
  if (!dateMatch || !clockMatch) return Number.NaN
  try {
    return wallInstant(date, clock.padStart(5, '0'), timezone)
  } catch {
    return Number.NaN
  }
}

/**
 * Times the model offered itself (`{ date, start_time, end_time }` in the
 * owner's timezone). Anything malformed or already past is dropped, so a bad
 * option never reaches the screen as a button.
 */
export function parseModelTimeOptions(
  raw: unknown,
  context: { timezone: string; now: Date; durationMinutes?: number; count?: number },
): TimeOption[] {
  if (!Array.isArray(raw)) return []
  const durationMs = (context.durationMinutes ?? DEFAULT_DURATION_MINUTES) * 60_000
  const options: TimeOption[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const value = entry as { date?: unknown; start_time?: unknown; end_time?: unknown }
    if (typeof value.date !== 'string' || typeof value.start_time !== 'string') continue
    const start = localClockInstant(value.date, value.start_time, context.timezone)
    if (!Number.isFinite(start) || start <= context.now.getTime()) continue
    const statedEnd = typeof value.end_time === 'string'
      ? localClockInstant(value.date, value.end_time, context.timezone)
      : Number.NaN
    const end = Number.isFinite(statedEnd) && statedEnd > start ? statedEnd : start + durationMs
    if (options.some((option) => option.start === new Date(start).toISOString())) continue
    options.push(describeTimeOption(start, end, context.now, context.timezone))
    if (options.length >= (context.count ?? DEFAULT_COUNT)) break
  }
  return options.sort((left, right) => left.start.localeCompare(right.start))
}

/** "today at 5:00 PM, 6:30 PM or 8:00 PM", or full labels when the days differ. */
export function listTimeOptions(options: readonly TimeOption[]): string {
  if (options.length === 0) return ''
  const sameDay = options.every((option) => option.day === options[0].day)
  const day = options[0].day === 'Today' || options[0].day === 'Tomorrow'
    ? options[0].day.toLowerCase()
    : options[0].day
  const parts = sameDay
    ? options.map((option) => option.time)
    : options.map((option) => `${option.day} at ${option.time}`)
  const joined = parts.length === 1
    ? parts[0]
    : `${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}`
  return sameDay ? `${day} at ${joined}` : joined
}

const MIN_OPEN_AFTER_START_MS = 15 * 60_000

/**
 * True when the option starts inside one of the owner's free windows with room
 * to begin. The length is not known yet at this point (a reminder is minutes,
 * a meeting an hour), so the full span is left to the availability check that
 * runs when the event is created.
 */
export function fitsFreeWindow(option: TimeOption, windows: readonly FreeWindow[]): boolean {
  const start = Date.parse(option.start)
  return windows.some((window) => Date.parse(window.start) <= start && start + MIN_OPEN_AFTER_START_MS <= Date.parse(window.end))
}

const CONTINUES_PREVIOUS_REQUEST = /^\s*(?:and|also|plus|same)\b|\b(?:too|as well|same (?:time|day))\b/i
// A bare ordinal is a date only with calendar context: "on the 2nd", "the 2nd of",
// never "my 2nd driving lesson".
const NAMES_A_DATE = /\b(?:\d{4}-\d{1,2}-\d{1,2}|(?:on\s+(?:the\s+)?|the\s+)\d{1,2}(?:st|nd|rd|th)|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\d{1,2}(?:st|nd|rd|th)\s+of\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|next\s+(?:week|month|year))\b/i

/**
 * The words to read the time frame from. A continuation ("and cancel
 * higgsfield too") inherits the day of the request before it; a new request,
 * or one that names its own date, never borrows an unrelated day.
 */
export function timeFrameText(message: string, previousUserTurn: string): string {
  if (resolveRequestedTimeFrame(message) || NAMES_A_DATE.test(message)) return message
  return CONTINUES_PREVIOUS_REQUEST.test(message) ? `${message} ${previousUserTurn}` : message
}

/**
 * A clock time the owner said. "3:00" alone could be morning or afternoon.
 * Its role: a `start` of the event (several mean any one of them), a `limit`
 * on it ("before 10 AM"), an `open-alternative` ("or any time after 2 PM"),
 * or a time in a named timezone ("10 AM Eastern"), which is not a reading of the
 * owner's own clock.
 */
export type StatedClockRole = 'start' | 'limit' | 'open-alternative' | 'other-zone'
export type StatedClockTime = { minutes: number; meridiemKnown: boolean; role: StatedClockRole }

const BOUND_BEFORE = /(?:\b(?:before|by|until|till|after|from|since|between|around|about|past|and|to|through|thru|than)|[-–])\s*$/i
const BOUND_AFTER = /^\s*(?:-|–|to\b|or\s+(?:earlier|later|so)\b|at\s+the\s+latest\b|onwards?\b)/i
// "10 AM or any time after 2 PM": a limit offered as an alternative opens a
// range, so the other time is no longer a required start. Exact alternatives
// ("10 AM or 2 PM") stay starts: either one is allowed, nothing else.
const OPENS_ALTERNATIVE_RANGE = /\bor\s+(?:at\s+)?(?:any\s?time\s+|some\s?time\s+)?(?:before|by|until|till|after|from|since|past|around|about)\s+$/i
const NAMED_ZONE = /^\s*\(?(?:[ECMP][SD]?T|GMT|UTC|BST|CET|IST|eastern|central|mountain|pacific|[a-z]+\s+time)\b/i

const CLOCK_TIME = /\b(?:(noon|midnight)|(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)|(\d{1,2}):(\d{2}))\b/gi
// "not at 10 AM": a time the owner ruled out is not a start to hold the options to.
const EXCLUDES = /\b(?:not|never|except|excluding|avoid(?:ing)?|other\s+than|anything\s+but|any\s?time\s+but)\s+(?:at\s+)?$/i
// "... or 2 PM", "..., 2 PM": carries on from the time before it.
const JOINS_PREVIOUS_TIME = /^\s*(?:,|,?\s*(?:or|nor|and))\s*(?:at\s+)?$/i
// "done by 11 AM or by noon": a second deadline, not another start. Only a
// deadline word repeats a deadline; "or after 2 PM" opens a new window.
const REPEATS_LIMIT = /^\s*,?\s*or\s+(?:at\s+)?(?:before|by|until|till)\s+$/i
// "10 or 11 AM": the hour before shares the AM/PM. Not "my 2nd call or 3 PM", not "March 5, 3 PM".
const SHARES_MERIDIEM = /(?:^|[^\d:.])(1[0-2]|[1-9])\s+or\s+(?:at\s+)?$/i

/** Every clock time the owner wrote ("3pm", "3:30 PM", "15:00", "noon"). */
export function statedClockTimes(text: string): StatedClockTime[] {
  const found: StatedClockTime[] = []
  let previous: { end: number; role: StatedClockRole; excluded: boolean } | null = null
  for (const match of text.matchAll(CLOCK_TIME)) {
    const sharedHour = match[4] ? text.slice(0, match.index).match(SHARES_MERIDIEM) : null
    // The words that say what this time is for come before the first hour of a pair.
    const before = sharedHour
      ? text.slice(0, match.index - sharedHour[0].length + sharedHour[0].indexOf(sharedHour[1]))
      : text.slice(0, match.index)
    const after = text.slice(match.index + match[0].length)
    const sincePrevious = previous ? text.slice(previous.end, match.index) : null
    const excluded = EXCLUDES.test(before)
      || (previous !== null && previous.excluded && JOINS_PREVIOUS_TIME.test(sincePrevious ?? ''))
    const repeatsLimit = previous !== null && previous.role === 'limit' && REPEATS_LIMIT.test(sincePrevious ?? '')
    const role: StatedClockRole = NAMED_ZONE.test(after)
      ? 'other-zone'
      : excluded || repeatsLimit
        ? 'limit'
        : OPENS_ALTERNATIVE_RANGE.test(before)
          ? 'open-alternative'
          : BOUND_BEFORE.test(before) || BOUND_AFTER.test(after) ? 'limit' : 'start'
    if (match[1]) {
      found.push({ minutes: match[1].toLowerCase() === 'noon' ? 12 * 60 : 0, meridiemKnown: true, role })
    } else if (match[4]) {
      const afternoon = /^p/i.test(match[4]) ? 12 : 0
      if (sharedHour) found.push({ minutes: (Number(sharedHour[1]) % 12 + afternoon) * 60, meridiemKnown: true, role })
      found.push({ minutes: (Number(match[2]) % 12 + afternoon) * 60 + Number(match[3] ?? 0), meridiemKnown: true, role })
    } else {
      const hour = Number(match[5])
      if (hour > 23) continue
      // "15:00" can only be afternoon; "3:00" is either half of the day.
      found.push({ minutes: hour * 60 + Number(match[6]), meridiemKnown: hour === 0 || hour > 12, role })
    }
    previous = { end: match.index + match[0].length, role, excluded }
  }
  return found
}

function localMinutesOf(instant: string, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant))
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  return read('hour') * 60 + read('minute')
}

/**
 * True when the option starts at a clock time the owner fixed. A limit never
 * cancels a fixed start. With no fixed start, an open alternative, or a time in
 * another timezone (which this check cannot compare), every option passes.
 */
export function keepsStatedClockTime(
  option: TimeOption,
  stated: readonly StatedClockTime[],
  timezone: string,
): boolean {
  if (stated.some((clock) => clock.role === 'other-zone' || clock.role === 'open-alternative')) return true
  const starts = stated.filter((clock) => clock.role === 'start')
  if (starts.length === 0) return true
  const minutes = localMinutesOf(option.start, timezone)
  return starts.some((clock) => clock.minutes === minutes
    || (!clock.meridiemKnown && (clock.minutes + 12 * 60) % (24 * 60) === minutes))
}
