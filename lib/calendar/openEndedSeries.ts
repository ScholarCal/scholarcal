import { endOfWholeLocalDays, isOpenEndedRecurrence, projectOpenEndedSeries, shiftLocalMidnightByDays, shiftLocalWallClock } from '@/lib/scheduling/recurrence'
import { seriesOccurrenceId } from '@/lib/calendar/seriesOccurrenceId'

/**
 * Repeating events with no end ("every year"), worked out rather than stored.
 *
 * Only the first occurrence is a row. The feed generates the later ones inside
 * the window being viewed, the same way birthdays and public holidays are
 * merged in, so the series never runs out and removing the one row removes all
 * of it.
 */

export type SeriesRootRow = {
  id: string
  start_time: string
  end_time: string
  all_day?: boolean | null
  recurrence_rule?: string | null
}

export type ProjectedSeriesRow<T extends SeriesRootRow> = T & {
  /** The stored row this occurrence belongs to. Edits and removal act on it. */
  series_root_id: string
}

type SeriesTimes = { start_time: string; end_time: string }

/** The stored rows that start a series with no end. */
export function openEndedSeriesRoots<T extends SeriesRootRow>(rows: T[]): T[] {
  return rows.filter((row) => isOpenEndedRecurrence(row.recurrence_rule))
}

/**
 * The later occurrences of each open-ended series that overlap the window.
 *
 * Each gets a per-date id (see seriesOccurrenceId) that does not depend on the
 * window, because clients cache events by id across separately loaded months,
 * and points back to its stored event through `series_root_id`.
 */
export function projectOpenEndedSeriesRows<T extends SeriesRootRow>(input: {
  roots: T[]
  windowStart: string
  windowEnd: string
  timezone: string
}): Array<ProjectedSeriesRow<T>> {
  const projected: Array<ProjectedSeriesRow<T>> = []

  for (const root of openEndedSeriesRoots(input.roots)) {
    let occurrences: ReturnType<typeof projectOpenEndedSeries>
    try {
      occurrences = projectOpenEndedSeries({
        start: root.start_time,
        end: root.end_time,
        allDay: root.all_day === true,
        timezone: input.timezone,
        recurrenceRule: root.recurrence_rule as string,
        windowStart: input.windowStart,
        windowEnd: input.windowEnd,
      })
    } catch {
      // One unreadable series must not take the rest of the calendar with it.
      continue
    }
    for (const occurrence of occurrences) {
      projected.push({
        ...root,
        id: seriesOccurrenceId(root.id, occurrence.date),
        start_time: occurrence.start_time,
        end_time: occurrence.end_time,
        series_root_id: root.id,
      })
    }
  }
  return projected
}

/**
 * Turn an edit made on a generated occurrence into an edit of its stored event.
 *
 * Editors send the occurrence's own dates back even when only the title
 * changed. Taken literally that would restart the series in the later year and
 * drop the earlier ones, so only the amount the times were moved by is applied
 * to the stored first occurrence. Times left as shown change nothing.
 */
export function rebaseOccurrenceEditOntoSeries(input: {
  root: SeriesRootRow
  occurrenceDate: string
  timezone: string
  submitted: Partial<SeriesTimes>
  /** Whether the event is all-day after this edit. Defaults to how it is stored. */
  allDayAfterEdit?: boolean
}): Partial<SeriesTimes> {
  const { root, submitted } = input
  let occurrence: SeriesTimes | undefined
  try {
    const dayMs = 24 * 60 * 60 * 1000
    const around = Date.parse(`${input.occurrenceDate}T12:00:00Z`)
    occurrence = projectOpenEndedSeries({
      start: root.start_time,
      end: root.end_time,
      allDay: root.all_day === true,
      timezone: input.timezone,
      recurrenceRule: root.recurrence_rule ?? '',
      windowStart: new Date(around - 2 * dayMs).toISOString(),
      windowEnd: new Date(around + 2 * dayMs).toISOString(),
    }).find((candidate) => candidate.date === input.occurrenceDate)
  } catch {
    occurrence = undefined
  }

  const shifted = (stored: string, shown: string | undefined, sent: string | undefined): string | undefined => {
    if (sent === undefined) return undefined
    const movedBy = shown === undefined ? Number.NaN : Date.parse(sent) - Date.parse(shown)
    // An occurrence that cannot be matched to the series must not move it.
    if (shown === undefined || !Number.isFinite(movedBy)) return stored
    // Times sent back exactly as shown are not an edit: keep what is stored.
    if (movedBy === 0) return stored
    // Whole days are moved as local days: the same day is not the same number
    // of hours in two different years when the clocks change. An all-day
    // event being given hours is a change of clock time, not of days.
    if (root.all_day === true && (input.allDayAfterEdit ?? true)) {
      return shiftLocalMidnightByDays({ stored, from: shown, to: sent, timezone: input.timezone })
    }
    // Timed moves are local clock moves for the same reason: 10am stays 10am.
    return shiftLocalWallClock({ stored, from: shown, to: sent, timezone: input.timezone })
  }

  // A timed series made all-day is whole local days from here on: move the
  // first year by the local days its start moved, and give it every day the
  // sent times touch. Shifting the old timed end would carry over any hour the
  // two years' clock changes put between them, and a midnight an hour early
  // loses the last day. Editors that only tick All-day send the timed hours
  // back (10-11am), which is that one day, not none. An end that does not
  // follow its start is left to the save's own check to refuse.
  if (root.all_day !== true && input.allDayAfterEdit === true && occurrence
    && submitted.start_time !== undefined && submitted.end_time !== undefined
    && Date.parse(submitted.end_time) > Date.parse(submitted.start_time)) {
    const firstDay = shiftLocalMidnightByDays({
      stored: root.start_time, from: occurrence.start_time, to: submitted.start_time, timezone: input.timezone,
    })
    return {
      start_time: firstDay,
      end_time: endOfWholeLocalDays({
        firstDay, start: submitted.start_time, end: submitted.end_time, timezone: input.timezone,
      }),
    }
  }

  const start = shifted(root.start_time, occurrence?.start_time, submitted.start_time)
  let end = shifted(root.end_time, occurrence?.end_time, submitted.end_time)
  // Later years of a timed series keep the first year's elapsed length, so the
  // stored end follows the length that was chosen, not the clock time: a clock
  // change inside the event in only one of the two years would otherwise make
  // the edited year come back an hour longer or shorter.
  const timedAfterEdit = !(input.allDayAfterEdit ?? root.all_day === true)
  const timesEdited = end !== root.end_time || (start ?? root.start_time) !== root.start_time
  if (timedAfterEdit && occurrence && submitted.end_time !== undefined && timesEdited) {
    const chosenLengthMs = Date.parse(submitted.end_time) - Date.parse(submitted.start_time ?? occurrence.start_time)
    if (Number.isFinite(chosenLengthMs)) {
      end = new Date(Date.parse(start ?? root.start_time) + chosenLengthMs).toISOString()
    }
  }
  return {
    ...(start !== undefined ? { start_time: start } : {}),
    ...(end !== undefined ? { end_time: end } : {}),
  }
}
