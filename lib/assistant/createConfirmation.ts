/**
 * What the assistant says after it has put an event on the calendar.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-018. The owner is told what was
 * created and when, and is asked about a reminder when the event has none.
 * Only called after a verified write (AST-008). Pure.
 */

export type CreatedEvent = {
  title: string
  startIso: string
  allDay?: boolean | null
}

export type CreateConfirmationInput = {
  event: CreatedEvent
  /** Where it went: "in ScholarCal", "on “Family”", "in ScholarCal and synced to Google". */
  placement: string
  /** Anything that did not go fully to plan, already worded for the owner. */
  warnings?: readonly string[]
  hasReminder: boolean
  timezone: string
  now: Date
}

export type CreateConfirmation = {
  /** What was created and when. */
  statement: string
  /** The statement, followed by the reminder question when the event has no reminder. */
  message: string
}

function dayKey(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant)
}

function dayPhrase(start: Date, now: Date, timezone: string): string {
  const startDay = dayKey(start, timezone)
  if (startDay === dayKey(now, timezone)) return 'today'
  if (startDay === dayKey(new Date(now.getTime() + 86_400_000), timezone)) return 'tomorrow'
  const sameYear = startDay.slice(0, 4) === dayKey(now, timezone).slice(0, 4)
  return `${new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }),
  }).format(start)}`
}

export function confirmCreatedEvent(input: CreateConfirmationInput): CreateConfirmation {
  const start = new Date(input.event.startIso)
  const day = dayPhrase(start, input.now, input.timezone)
  const when = input.event.allDay
    ? `${day}, all day`
    : `${day} at ${new Intl.DateTimeFormat('en-US', { timeZone: input.timezone, hour: 'numeric', minute: '2-digit' }).format(start)}`
  const warnings = (input.warnings ?? []).length > 0 ? ` ${(input.warnings ?? []).join(' ')}` : ''
  const statement = `"${input.event.title}" was created ${input.placement} for ${when}.${warnings}`
  return {
    statement,
    message: input.hasReminder ? statement : `${statement} Would you like me to add a reminder?`,
  }
}
