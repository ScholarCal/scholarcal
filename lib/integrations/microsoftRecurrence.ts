import { parseCoreRRule } from '@/lib/scheduling/recurrence'

const ALLOWED_RRULE_FIELDS = new Set(['FREQ', 'INTERVAL', 'BYDAY', 'COUNT', 'UNTIL'])

const MICROSOFT_WEEKDAYS = {
  SU: 'sunday',
  MO: 'monday',
  TU: 'tuesday',
  WE: 'wednesday',
  TH: 'thursday',
  FR: 'friday',
  SA: 'saturday',
} as const

type MicrosoftWeekday = typeof MICROSOFT_WEEKDAYS[keyof typeof MICROSOFT_WEEKDAYS]

export type MicrosoftGraphRecurrence = {
  pattern:
    | { type: 'daily'; interval: number }
    | {
        type: 'weekly'
        interval: number
        daysOfWeek: MicrosoftWeekday[]
        firstDayOfWeek: MicrosoftWeekday
      }
    | { type: 'absoluteMonthly'; interval: number; dayOfMonth: number }
    | { type: 'absoluteYearly'; interval: number; dayOfMonth: number; month: number }
  range:
    | {
        type: 'numbered'
        startDate: string
        numberOfOccurrences: number
        recurrenceTimeZone: string
      }
    | {
        type: 'endDate'
        startDate: string
        endDate: string
        recurrenceTimeZone: string
      }
    | {
        type: 'noEnd'
        startDate: string
        recurrenceTimeZone: string
      }
}

function recurrenceError(message: string): Error {
  return new Error(`MICROSOFT_RECURRENCE_UNSUPPORTED: ${message}`)
}

function ruleFields(value: string): Map<string, string> {
  const raw = value.trim().replace(/^RRULE:/i, '')
  if (!raw) throw recurrenceError('The recurrence rule is empty')

  const fields = new Map<string, string>()
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=')
    if (separator <= 0 || separator === part.length - 1) {
      throw recurrenceError(`Invalid recurrence clause: ${part || '(empty)'}`)
    }
    const key = part.slice(0, separator).trim().toUpperCase()
    const fieldValue = part.slice(separator + 1).trim().toUpperCase()
    if (!ALLOWED_RRULE_FIELDS.has(key)) {
      throw recurrenceError(`${key} is not supported by the ScholarCal Microsoft recurrence contract`)
    }
    if (fields.has(key)) throw recurrenceError(`${key} may only appear once`)
    fields.set(key, fieldValue)
  }
  return fields
}

/** Return the calendar date represented by an instant in the event's IANA timezone. */
export function microsoftCalendarDate(value: string, timezone: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const instant = new Date(value)
  if (Number.isNaN(instant.getTime())) throw new Error('Invalid Microsoft event date')

  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant)
  } catch {
    throw new Error(`Invalid Microsoft event timezone: ${timezone}`)
  }

  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value
  const year = read('year')
  const month = read('month')
  const day = read('day')
  if (!year || !month || !day) throw new Error('Could not determine Microsoft event calendar date')
  return `${year}-${month}-${day}`
}

function weekdayForCalendarDate(date: string): MicrosoftWeekday {
  const weekdayIndex = new Date(`${date}T12:00:00Z`).getUTCDay()
  const coreCode = (['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const)[weekdayIndex]
  return MICROSOFT_WEEKDAYS[coreCode]
}

type CoreRule = ReturnType<typeof parseCoreRRule>

/** One Microsoft Graph pattern builder per supported frequency. */
const MICROSOFT_PATTERN_BUILDERS: Record<
  CoreRule['frequency'],
  (rule: CoreRule, startDate: string) => MicrosoftGraphRecurrence['pattern']
> = {
  DAILY: (rule) => ({ type: 'daily', interval: rule.interval }),
  WEEKLY: (rule, startDate) => {
    const firstDayOfWeek = weekdayForCalendarDate(startDate)
    return {
      type: 'weekly',
      interval: rule.interval,
      daysOfWeek: rule.byDay.length > 0
        ? Array.from(new Set(rule.byDay.map((day) => MICROSOFT_WEEKDAYS[day])))
        : [firstDayOfWeek],
      // Align interval blocks with the core expansion contract's first date.
      firstDayOfWeek,
    }
  },
  MONTHLY: (rule, startDate) => ({
    type: 'absoluteMonthly',
    interval: rule.interval,
    dayOfMonth: Number(startDate.slice(8, 10)),
  }),
  YEARLY: (rule, startDate) => ({
    type: 'absoluteYearly',
    interval: rule.interval,
    dayOfMonth: Number(startDate.slice(8, 10)),
    month: Number(startDate.slice(5, 7)),
  }),
}

function microsoftRange(rule: CoreRule, startDate: string, timezone: string): MicrosoftGraphRecurrence['range'] {
  if (rule.count != null) {
    return { type: 'numbered', startDate, numberOfOccurrences: rule.count, recurrenceTimeZone: timezone }
  }
  if (rule.until != null) {
    return { type: 'endDate', startDate, endDate: rule.until, recurrenceTimeZone: timezone }
  }
  // No COUNT and no UNTIL: the core rule only allows that for a series meant to run with no end.
  return { type: 'noEnd', startDate, recurrenceTimeZone: timezone }
}

export function buildMicrosoftGraphRecurrence(input: {
  recurrenceRule: string
  startTime: string
  timezone: string
}): MicrosoftGraphRecurrence {
  const fields = ruleFields(input.recurrenceRule)
  let coreRule: CoreRule
  try {
    coreRule = parseCoreRRule(input.recurrenceRule)
  } catch (error) {
    throw recurrenceError(error instanceof Error ? error.message : 'Invalid recurrence rule')
  }

  if (coreRule.count != null && coreRule.until != null) {
    throw recurrenceError('Use COUNT or UNTIL, not both')
  }
  if (coreRule.frequency !== 'WEEKLY' && fields.has('BYDAY')) {
    throw recurrenceError(`BYDAY is only supported with WEEKLY recurrence`)
  }

  const startDate = microsoftCalendarDate(input.startTime, input.timezone)
  if (coreRule.until && coreRule.until < startDate) {
    throw recurrenceError('UNTIL cannot be before the first event date')
  }

  const pattern = MICROSOFT_PATTERN_BUILDERS[coreRule.frequency](coreRule, startDate)

  const range = microsoftRange(coreRule, startDate, input.timezone)

  return { pattern, range }
}
