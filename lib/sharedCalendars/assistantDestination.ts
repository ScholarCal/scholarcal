import type { AccessibleSharedCalendar } from './access'
import { PERSONAL_CALENDAR_ID, type WritableCalendarDestination } from './destination'

export type AssistantCalendarResolution =
  | { kind: 'personal'; destination: WritableCalendarDestination }
  | { kind: 'shared'; destination: WritableCalendarDestination }
  | {
      kind: 'clarification'
      code: 'SHARED_CALENDAR_AMBIGUOUS' | 'SHARED_CALENDAR_READ_ONLY' | 'SHARED_CALENDAR_UNAVAILABLE'
      message: string
    }

export function normalizedCalendarText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function personalDestination(): WritableCalendarDestination {
  return {
    kind: 'personal',
    id: PERSONAL_CALENDAR_ID,
    name: 'Personal',
    sharedCalendarId: null,
    role: null,
  }
}

export function sharedDestination(calendar: AccessibleSharedCalendar): WritableCalendarDestination {
  return {
    kind: 'shared',
    id: calendar.id,
    name: calendar.name,
    sharedCalendarId: calendar.id,
    role: calendar.role,
  }
}

function names(calendars: AccessibleSharedCalendar[]): string {
  return calendars.map((calendar) => `“${calendar.name}”`).join(', ')
}

function explicitlyNamesDestination(message: string, calendarName: string): boolean {
  const text = normalizedCalendarText(message)
  const name = normalizedCalendarText(calendarName)
  if (!name || !text.includes(name)) return false

  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  const namedCalendar = new RegExp(`\\b${escapedName}\\s+calendar\\b`).test(text)
  const calendarNamed = new RegExp(`\\bcalendar\\s+(?:(?:named|called)\\s+)?${escapedName}\\b`).test(text)
  const destinationPhrase = new RegExp(
    `\\b(?:to|on|into)\\s+(?:my\\s+|the\\s+)?${escapedName}(?:\\s+calendar)?\\b`,
  ).test(text)

  // The calendar cue must be attached to this name. A message such as
  // "check my calendar and schedule with Hanna and Ethan" names attendees,
  // not a shared write destination.
  return namedCalendar || calendarNamed || destinationPhrase
}

function editDistance(left: string, right: string): number {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index)
  for (let i = 1; i <= left.length; i++) {
    let previous = row[0]
    row[0] = i
    for (let j = 1; j <= right.length; j++) {
      const old = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + Number(left[i - 1] !== right[j - 1]))
      previous = old
    }
  }
  return row[right.length]
}

/** Resolves a named shared destination without allowing a typo to write to Personal. */
export class AssistantCalendarDestinationPolicy {
  resolve(message: string, calendars: AccessibleSharedCalendar[]): AssistantCalendarResolution {
    const namedMatches = calendars.filter((calendar) => explicitlyNamesDestination(message, calendar.name))
    if (namedMatches.length > 1) {
      return {
        kind: 'clarification', code: 'SHARED_CALENDAR_AMBIGUOUS',
        message: `Which shared calendar should I use: ${names(namedMatches)}? Nothing was scheduled yet.`,
      }
    }
    if (namedMatches.length === 1) {
      const calendar = namedMatches[0]
      return calendar.role === 'viewer'
        ? { kind: 'clarification', code: 'SHARED_CALENDAR_READ_ONLY',
            message: `You can view “${calendar.name}”, but you cannot add events to it. Nothing was scheduled.` }
        : { kind: 'shared', destination: sharedDestination(calendar) }
    }

    const typoSuggestion = this.suggestionForTypo(message, calendars)
    if (typoSuggestion) return typoSuggestion

    const asksForGenericSharedCalendar = /\b(?:shared|team|collaborative)\s+calendar\b/.test(normalizedCalendarText(message))
    if (asksForGenericSharedCalendar) {
      const writable = calendars.filter((calendar) => calendar.role !== 'viewer')
      if (writable.length === 1) return { kind: 'shared', destination: sharedDestination(writable[0]) }
      if (writable.length > 1) {
        return { kind: 'clarification', code: 'SHARED_CALENDAR_AMBIGUOUS',
          message: `Which shared calendar should I use: ${names(writable)}? Nothing was scheduled yet.` }
      }
      return { kind: 'clarification', code: 'SHARED_CALENDAR_UNAVAILABLE',
        message: 'You do not currently have a shared calendar you can write to. Nothing was scheduled.' }
    }
    return { kind: 'personal', destination: personalDestination() }
  }

  suggestionForTypo(message: string, calendars: AccessibleSharedCalendar[]): AssistantCalendarResolution | null {
    const normalized = normalizedCalendarText(message)
    const requested = normalized.match(/\b(?:on|to|into)\s+(?:my\s+|the\s+)?([a-z0-9 ]{2,40}?)\s+calendar\b/)
      ?? normalized.match(/\bcalendar\s+(?:named\s+|called\s+)?([a-z0-9 ]{2,40})\b/)
    if (!requested) return null
    const name = requested[1].trim()
    const close = calendars.filter((calendar) => {
      const candidate = normalizedCalendarText(calendar.name)
      return candidate !== name && editDistance(name, candidate) <= Math.min(2, Math.floor(candidate.length / 3))
    })
    if (close.length !== 1) return null
    return {
      kind: 'clarification',
      code: 'SHARED_CALENDAR_AMBIGUOUS',
      message: `Which shared calendar should I use: “${close[0].name}”? Nothing was scheduled yet.`,
    }
  }
}

/**
 * Resolve only calendar intent expressed in the user's current message.
 * Model output and UI visibility are intentionally not inputs, so neither can
 * silently reroute a write away from Personal.
 */
export function resolveAssistantCalendarDestination(
  message: string,
  calendars: AccessibleSharedCalendar[],
): AssistantCalendarResolution {
  return new AssistantCalendarDestinationPolicy().resolve(message, calendars)
}

export function formatAssistantCalendarContext(calendars: AccessibleSharedCalendar[]): string {
  const rows = calendars.length > 0
    ? calendars.map((calendar) => {
        const safeName = calendar.name.replace(/[\r\n]+/g, ' ').slice(0, 100)
        return `• id: ${calendar.id} | “${safeName}” | role: ${calendar.role}`
      }).join('\n')
    : '• No shared calendars are currently accessible.'
  return `

━━━ SCHOLARCAL CALENDAR DESTINATIONS ━━━━━━━━━━━━━━━━━━━━━━━━━
Personal is the default destination. Shared calendars available to the user:
${rows}
Only owner/editor calendars are writable. Never infer a shared destination from visibility, attendees, or an event title.`
}
