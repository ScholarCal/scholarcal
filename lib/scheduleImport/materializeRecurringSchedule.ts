import type { ParsedRecurringScheduleEvent } from './parseScheduleSources'
import { getTimezoneOffsetString } from '@/lib/utils/timezone'

export const SCHEDULE_UPLOAD_BATCH_TAG_PREFIX = 'schedule-upload:'

export type ScheduleImportDestination = {
  sharedCalendarId: string | null
}

export type MaterializedScheduleRow = Record<string, unknown> & {
  user_id: string
  title: string
  start_time: string
  end_time: string
  shared_calendar_id: string | null
  tags: string[]
}

function dateAtNoonUtc(value: string): Date {
  const date = new Date(`${value}T12:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error('Invalid schedule start date')
  }
  return date
}

function calendarDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function addCalendarDays(value: string, days: number): string {
  const date = dateAtNoonUtc(value)
  date.setUTCDate(date.getUTCDate() + days)
  return calendarDate(date)
}

function toDayIndex(day: string): number {
  return {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
  }[day.toLowerCase()] ?? 1
}

function firstCalendarDateForDay(startDate: string, targetDayIndex: number): string {
  const start = dateAtNoonUtc(startDate)
  let difference = targetDayIndex - start.getUTCDay()
  if (difference < 0) difference += 7
  return addCalendarDays(startDate, difference)
}

function localTimeToIso(date: string, hhmm: string, timezone: string): string {
  const offset = timezone === 'UTC' ? 'Z' : getTimezoneOffsetString(date, hhmm, timezone)
  return new Date(`${date}T${hhmm}:00${offset}`).toISOString()
}

/**
 * PROTECTED SURFACE: pure materialization core for parsed weekly schedules.
 *
 * Parsing, destination authorization, storage, and persistence intentionally
 * live outside this function. That keeps this proven transformation stable as
 * new upload formats or calendar-selection adapters are added around it. Keep
 * its regression tests green and extend behavior through those adapters.
 */
export function materializeRecurringSchedule(params: {
  userId: string
  parsedEvents: ParsedRecurringScheduleEvent[]
  startDate: string
  timezone: string
  sourceTag: string
  uploadBatchId: string
  destination: ScheduleImportDestination
} & ({ durationWeeks: number; termEnd?: never } | { termEnd: string; durationWeeks?: never })): MaterializedScheduleRow[] {
  const endExclusiveDate = params.termEnd !== undefined
    ? addCalendarDays(params.termEnd, 1)
    : addCalendarDays(params.startDate, params.durationWeeks * 7)
  const recurrenceEndDate = addCalendarDays(endExclusiveDate, -1)
  const rows: MaterializedScheduleRow[] = []

  for (const event of params.parsedEvents) {
    let occurrenceDate = firstCalendarDateForDay(params.startDate, toDayIndex(event.day_of_week))

    while (occurrenceDate < endExclusiveDate) {
      const startIso = localTimeToIso(occurrenceDate, event.start_time, params.timezone)
      let endDate = occurrenceDate
      let endIso = localTimeToIso(endDate, event.end_time, params.timezone)
      if (new Date(endIso) <= new Date(startIso)) {
        endDate = addCalendarDays(occurrenceDate, 1)
        endIso = localTimeToIso(endDate, event.end_time, params.timezone)
      }

      rows.push({
        user_id: params.userId,
        title: event.title,
        description: event.notes ?? null,
        location: event.location ?? null,
        start_time: startIso,
        end_time: endIso,
        status: 'scheduled',
        source: 'schedule_upload_ai',
        shared_calendar_id: params.destination.sharedCalendarId,
        // Deliberately no colour. A stored colour now means "a human chose this",
        // and the read layer derives the rest from the event's owner and course —
        // which is what lets two people on one shared calendar tell their classes
        // apart. Stamping a title-hashed colour here defeated that and, because
        // it hashed the raw title, put "MATH 221 Lecture" and "MATH 221
        // Discussion" on unrelated colours. See lib/calendar/eventColors.ts.
        tags: [
          params.sourceTag,
          'recurring-upload',
          `${SCHEDULE_UPLOAD_BATCH_TAG_PREFIX}${params.uploadBatchId}`,
        ],
        is_recurring: true,
        recurrence_rule: params.termEnd
          ? 'FREQ=WEEKLY;UNTIL=' + recurrenceEndDate.replace(/-/g, '')
          : JSON.stringify({
              frequency: 'weekly',
              interval: 1,
              endDate: localTimeToIso(recurrenceEndDate, '23:59', params.timezone),
            }),
      })

      occurrenceDate = addCalendarDays(occurrenceDate, 7)
    }
  }

  return rows
}
