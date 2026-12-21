/**
 * The days and periods the owner named in a message ("december 16", "this
 * friday", "in december", "next week"), as stretches of their calendar.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-013. Pure: no I/O, injected `now`.
 * Each way of naming a date is one `NamedSpanRule`; a new phrasing is a new
 * rule. Reading too much is harmless here (a few extra events are loaded), so
 * a phrase with two common meanings ("next friday") yields both.
 */

import { localHourInstant } from '@/lib/scheduling/freeWindows'
import type { EventSpan } from './types'

const DAY_MS = 86_400_000

/** A calendar date in the owner's timezone. `month` is 1-12. */
export type CalendarDay = { year: number; month: number; day: number }

/** Whole days counted from the owner's today; `from` and `to` are both included. */
export type DayRange = { from: number; to: number; label: string }

export interface NamedSpanRule {
  find(text: string, today: CalendarDay): DayRange[]
}

function utcNoon(day: CalendarDay): number {
  return Date.UTC(day.year, day.month - 1, day.day, 12)
}

function offsetOf(day: CalendarDay, today: CalendarDay): number {
  return Math.round((utcNoon(day) - utcNoon(today)) / DAY_MS)
}

function dayAt(offset: number, today: CalendarDay): CalendarDay {
  const date = new Date(utcNoon(today) + offset * DAY_MS)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

function isRealDate(day: CalendarDay): boolean {
  const date = new Date(utcNoon(day))
  return date.getUTCFullYear() === day.year && date.getUTCMonth() + 1 === day.month && date.getUTCDate() === day.day
}

function dayLabel(day: CalendarDay): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  }).format(new Date(utcNoon(day)))
}

function singleDay(offset: number, today: CalendarDay): DayRange {
  return { from: offset, to: offset, label: dayLabel(dayAt(offset, today)) }
}

const MONTHS: ReadonlyArray<{ month: number; pattern: string }> = [
  { month: 1, pattern: 'jan(?:uary)?' },
  { month: 2, pattern: 'feb(?:ruary)?' },
  { month: 3, pattern: 'mar(?:ch)?' },
  { month: 4, pattern: 'apr(?:il)?' },
  { month: 5, pattern: 'may' },
  { month: 6, pattern: 'june?' },
  { month: 7, pattern: 'july?' },
  { month: 8, pattern: 'aug(?:ust)?' },
  { month: 9, pattern: 'sept?(?:ember)?' },
  { month: 10, pattern: 'oct(?:ober)?' },
  { month: 11, pattern: 'nov(?:ember)?' },
  { month: 12, pattern: 'dec(?:ember)?' },
]
const MONTH_NAME = `(${MONTHS.map((entry) => entry.pattern).join('|')})`

function monthNumber(word: string): number {
  const lower = word.toLowerCase()
  return MONTHS.find((entry) => new RegExp(`^${entry.pattern}$`).test(lower))?.month ?? 0
}

/**
 * A date said without its year is the coming one, unless it only just passed:
 * "november 28" asked on December 1 is last week, not next year.
 */
const RECENT_PAST_DAYS = 60

function nearestYear(month: number, day: number, today: CalendarDay): CalendarDay {
  const thisYear = { year: today.year, month, day }
  return offsetOf(thisYear, today) >= -RECENT_PAST_DAYS ? thisYear : { year: today.year + 1, month, day }
}

/** "2026-12-16" */
export class IsoDateRule implements NamedSpanRule {
  find(text: string, today: CalendarDay): DayRange[] {
    const found: DayRange[] = []
    for (const match of text.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) {
      const day = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
      if (isRealDate(day)) found.push(singleDay(offsetOf(day, today), today))
    }
    return found
  }
}

/** "december 16", "dec 16th, 2026", "16th of december", "16 dec" */
export class MonthDayRule implements NamedSpanRule {
  private readonly monthFirst = new RegExp(String.raw`\b${MONTH_NAME}\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!:)(?:,?\s+(\d{4})\b)?`, 'gi')
  private readonly dayFirst = new RegExp(String.raw`(?<![\d:])\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?${MONTH_NAME}\b(?:,?\s+(\d{4})\b)?`, 'gi')

  find(text: string, today: CalendarDay): DayRange[] {
    const found: DayRange[] = []
    const add = (monthWord: string, dayText: string, yearText: string | undefined) => {
      const month = monthNumber(monthWord)
      const dayOfMonth = Number(dayText)
      const day = yearText
        ? { year: Number(yearText), month, day: dayOfMonth }
        : nearestYear(month, dayOfMonth, today)
      if (month > 0 && isRealDate(day)) found.push(singleDay(offsetOf(day, today), today))
    }
    for (const match of text.matchAll(this.monthFirst)) add(match[1], match[2], match[3])
    for (const match of text.matchAll(this.dayFirst)) add(match[2], match[1], match[3])
    return found
  }
}

/** "today", "tonight", "tomorrow", "yesterday", "the day after tomorrow" */
export class RelativeDayRule implements NamedSpanRule {
  private readonly phrases: ReadonlyArray<{ pattern: RegExp; offset: number }> = [
    { pattern: /\bday\s+after\s+tomorrow\b/i, offset: 2 },
    { pattern: /\btomorrow\b/i, offset: 1 },
    { pattern: /\b(?:today|tonight|this\s+(?:morning|afternoon|evening))\b/i, offset: 0 },
    { pattern: /\byesterday\b/i, offset: -1 },
  ]

  find(text: string, today: CalendarDay): DayRange[] {
    return this.phrases
      .filter((phrase) => phrase.pattern.test(text))
      .map((phrase) => singleDay(phrase.offset, today))
  }
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const

/** "friday", "this friday", "next friday", "last friday" */
export class WeekdayRule implements NamedSpanRule {
  private readonly pattern = new RegExp(String.raw`\b(?:(this|next|last)\s+)?(${WEEKDAYS.join('|')})\b`, 'gi')

  find(text: string, today: CalendarDay): DayRange[] {
    const todayWeekday = new Date(utcNoon(today)).getUTCDay()
    const found: DayRange[] = []
    for (const match of text.matchAll(this.pattern)) {
      const modifier = match[1]?.toLowerCase()
      const weekday = WEEKDAYS.indexOf(match[2].toLowerCase() as typeof WEEKDAYS[number])
      const coming = (weekday - todayWeekday + 7) % 7
      if (modifier === 'last') {
        found.push(singleDay(coming === 0 ? -7 : coming - 7, today))
      } else if (modifier === 'next') {
        // People mean either the coming one or the one a week later; both are read.
        if (coming > 0) found.push(singleDay(coming, today))
        found.push(singleDay(coming + 7, today))
      } else {
        found.push(singleDay(coming, today))
      }
    }
    return found
  }
}

/** "in december", "for january", "this november": the whole month. */
export class MonthRule implements NamedSpanRule {
  // "may" and "march" are also ordinary words, so a month alone needs a lead-in.
  private readonly pattern = new RegExp(String.raw`\b(?:in|during|for|this|throughout|(?:end|rest|middle|start|beginning)\s+of)\s+${MONTH_NAME}\b(?!\.?\s+\d{1,2}(?:st|nd|rd|th)?\b(?!:))(?:\s+(\d{4})\b)?`, 'gi')

  find(text: string, today: CalendarDay): DayRange[] {
    const found: DayRange[] = []
    for (const match of text.matchAll(this.pattern)) {
      const month = monthNumber(match[1])
      if (month === 0) continue
      const lastDayOfMonth = new Date(Date.UTC(today.year, month, 0, 12)).getUTCDate()
      const year = match[2] ? Number(match[2]) : nearestYear(month, lastDayOfMonth, today).year
      const last = { year, month, day: new Date(Date.UTC(year, month, 0, 12)).getUTCDate() }
      const first = { year: last.year, month, day: 1 }
      found.push({
        from: offsetOf(first, today),
        to: offsetOf(last, today),
        label: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(utcNoon(first))),
      })
    }
    return found
  }
}

/** "this week" (today through Sunday) and "next week" (Monday through Sunday). */
export class WeekRule implements NamedSpanRule {
  find(text: string, today: CalendarDay): DayRange[] {
    const todayWeekday = new Date(utcNoon(today)).getUTCDay()
    const untilSunday = (7 - todayWeekday) % 7
    const found: DayRange[] = []
    if (/\bthis\s+week\b/i.test(text)) found.push({ from: 0, to: untilSunday, label: 'this week' })
    if (/\bnext\s+week\b/i.test(text)) found.push({ from: untilSunday + 1, to: untilSunday + 7, label: 'next week' })
    return found
  }
}

export function defaultNamedSpanRules(): NamedSpanRule[] {
  return [
    new IsoDateRule(),
    new MonthDayRule(),
    new RelativeDayRule(),
    new WeekdayRule(),
    new MonthRule(),
    new WeekRule(),
  ]
}

function todayIn(timezone: string, now: Date): CalendarDay {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now)
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  return { year: read('year'), month: read('month'), day: read('day') }
}

export class NamedSpanResolver {
  constructor(
    private readonly rules: readonly NamedSpanRule[] = defaultNamedSpanRules(),
  ) {}

  resolve(text: string, now: Date, timezone: string): EventSpan[] {
    const today = todayIn(timezone, now)
    const seen = new Set<string>()
    const spans: EventSpan[] = []
    for (const range of this.rules.flatMap((rule) => rule.find(text, today))) {
      if (range.to < range.from) continue
      const key = `${range.from}:${range.to}`
      if (seen.has(key)) continue
      seen.add(key)
      spans.push({
        startIso: new Date(localHourInstant(now, timezone, range.from, 0)).toISOString(),
        endIso: new Date(localHourInstant(now, timezone, range.to + 1, 0)).toISOString(),
        label: range.label,
        singleDay: range.from === range.to,
      })
    }
    return spans
  }
}
