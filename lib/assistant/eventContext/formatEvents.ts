/**
 * Writes the gathered events as the YOUR RELEVANT EVENTS section of the
 * assistant's context.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-013. Every event is listed under its
 * date, and each day or period the owner named says whether its list is
 * complete, so "nothing on December 16" can be said with confidence. Pure.
 */

import type { AssistantEventRow, EventSelection, SpanCoverage } from './types'

export type EventFormatOptions = {
  timezone: string
  /** The shared calendar's name, or null when it is not one the owner can see. */
  sharedCalendarName(id: string): string | null
}

function dayKey(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(instant))
}

function dayHeading(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  }).format(new Date(instant))
}

function clock(instant: string, timezone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hour: 'numeric', minute: '2-digit',
  }).format(new Date(instant))
}

function when(event: AssistantEventRow, timezone: string): string {
  if (event.all_day) {
    // The stored end is the midnight after the last day it covers.
    const lastDay = new Date(Date.parse(event.end_time) - 1).toISOString()
    return dayKey(event.start_time, timezone) === dayKey(lastDay, timezone) || Date.parse(lastDay) < Date.parse(event.start_time)
      ? 'all day'
      : `all day through ${dayHeading(lastDay, timezone)}`
  }
  // A Canvas due date is a moment, not a stretch of time.
  if (event.start_time === event.end_time) return `at ${clock(event.start_time, timezone)}`
  const endsAnotherDay = dayKey(event.start_time, timezone) !== dayKey(event.end_time, timezone)
  const end = endsAnotherDay
    ? `${dayHeading(event.end_time, timezone)} ${clock(event.end_time, timezone)}`
    : clock(event.end_time, timezone)
  return `${clock(event.start_time, timezone)} – ${end}`
}

const CONNECTED_CALENDAR_NAMES: Readonly<Record<string, string>> = {
  google: 'Google Calendar',
  microsoft: 'Outlook',
  canvas: 'Canvas',
}

function eventLine(event: AssistantEventRow, options: EventFormatOptions): string {
  const location = event.location ? ` @ ${event.location}` : ''
  if (event.view_only) {
    // No id: there is nothing in ScholarCal to update for this one.
    const calendar = CONNECTED_CALENDAR_NAMES[event.source ?? ''] ?? 'connected calendar'
    return `• "${event.title}" ${when(event, options.timezone)}${location} [${calendar}, view only]`
  }
  const source = event.source && event.source !== 'manual' && event.source !== 'ai' ? ` [${event.source}]` : ''
  const calendar = event.shared_calendar_id
    ? ` [Shared: ${options.sharedCalendarName(event.shared_calendar_id) ?? event.shared_calendar_id}]`
    : ' [Personal]'
  return `• id: ${event.id} | "${event.title}" ${when(event, options.timezone)}${location}${source}${calendar}`
}

function coverageLine(coverage: SpanCoverage, timezone: string): string {
  const { span, complete, count, loadedThroughIso } = coverage
  if (count === 0) return `• ${span.label}: no events.`
  if (complete) return `• ${span.label}: every event is listed below (${count}).`
  const through = loadedThroughIso ? ` through ${dayHeading(loadedThroughIso, timezone)}` : ''
  return `• ${span.label}: only the first ${count} events are listed below${through}; there may be more after that.`
}

/** The section text, or '' when there is nothing to say. */
export function formatAssistantEvents(selection: EventSelection, options: EventFormatOptions): string {
  const { events, coverage } = selection
  if (events.length === 0 && coverage.length === 0) return ''

  const lines: string[] = [
    '━━━ YOUR RELEVANT EVENTS ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    'Listed by date in the user\'s timezone. This is NOT the whole calendar: it holds the events nearest to now, every event on a day or period the user named, and events whose title matches the user\'s words.',
    'An event that runs over several days is listed once, under the day it starts, with the day it ends.',
    'Use the id field when the user asks to reschedule or update an event.',
    'Events marked "view only" live in a connected Google, Outlook or Canvas calendar. They are real commitments and you can tell the user about them, but they have no id: you cannot reschedule, update or cancel them, so say that plainly if asked.',
  ]
  // Leave room for the rest of the 32k scheduling context.
  const details = events.length <= 300 ? events.map(event => eventLine(event, options)) : []
  const summarize = events.length > 300 || details.join('\n').length + events.length * 32 > 22000
  if (coverage.length > 0) {
    lines.push('', 'DAYS AND PERIODS THE USER NAMED:')
    for (const entry of coverage) lines.push(summarize
      ? `• ${entry.span.label}: ${entry.count} events (summarized).`
      : coverageLine(entry, options.timezone))
  }

  if (summarize) {
    const counts = new Map<string, number>()
    for (const event of events) {
      const key = `${dayHeading(event.start_time, options.timezone)} / ${event.view_only ? event.source : 'ScholarCal'}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    lines.push(`${events.length} distinct events summarized by start date and calendar. Individual details omitted. Do not infer open time from counts.`)
    for (const [key, count] of counts) lines.push(`${key}: ${count}`)
    return lines.join('\n') + '\n'
  }

  let currentDay = ''
  for (const [index, event] of events.entries()) {
    const key = dayKey(event.start_time, options.timezone)
    if (key !== currentDay) {
      currentDay = key
      lines.push('', `${dayHeading(event.start_time, options.timezone)}:`)
    }
    lines.push(details[index])
  }
  return `${lines.join('\n')}\n`
}
