import { addCalendarDays, clockToMinutes, crossesMidnight, MAX_OVERNIGHT_MINUTES } from './validate'

const DAY_MINUTES = 24 * 60

/** When an event happens, in the owner's local calendar. `end_date` is the inclusive last day. */
export type LocalEventSpan = {
  date: string
  end_date: string
  start_time: string
  end_time: string
  all_day: boolean
}

/** The timing an update asks for. Missing means unchanged; a null `end_date` drops the extra days. */
export type EventSpanChange = {
  date?: string
  end_date?: string | null
  start_time?: string
  end_time?: string
  all_day?: boolean
}

export type UpdatedEventSpan = {
  date: string
  /** Undefined means one day, or an evening running past midnight, which the clocks already say. */
  end_date: string | undefined
  start_time: string
  end_time: string
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / (DAY_MINUTES * 60_000))
}

/**
 * AST-077: where an event lands after an update.
 *
 * The saved end day belongs to the saved start day. Keeping it while the start
 * moves put the end before the start (an 11:30 PM to 12:30 AM event could not be
 * moved to a later day at all) or, moving earlier, stretched the event across
 * every day in between. The end always moves with the start instead.
 */
export function updatedEventSpan(existing: LocalEventSpan, change: EventSpanChange): UpdatedEventSpan {
  const date = change.date ?? existing.date
  const allDay = change.all_day ?? existing.all_day
  const start_time = change.start_time ?? existing.start_time
  const extraDays = daysBetween(existing.date, existing.end_date)
  const oneDay = (end: string) => (end === date ? undefined : end)

  if (change.end_date !== undefined) {
    const end_time = change.end_time ?? existing.end_time
    // "11:30 PM to 12:30 AM" with the start day repeated as the end day.
    const overnight = !allDay && change.end_date === date && crossesMidnight(start_time, end_time)
    return { date, end_date: overnight ? undefined : change.end_date ?? undefined, start_time, end_time }
  }

  if (allDay || existing.all_day) {
    return { date, end_date: oneDay(addCalendarDays(date, extraDays)), start_time, end_time: change.end_time ?? existing.end_time }
  }

  const minutes = extraDays * DAY_MINUTES + clockToMinutes(existing.end_time) - clockToMinutes(existing.start_time)
  if (change.end_time === undefined) {
    // Only the start moved: keep the length.
    const end = clockToMinutes(start_time) + minutes
    const clock = end % DAY_MINUTES
    return {
      date,
      end_date: oneDay(addCalendarDays(date, Math.floor(end / DAY_MINUTES))),
      start_time,
      end_time: `${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`,
    }
  }

  // Both ends are named. A short event is fully described by its clocks; only a
  // genuinely long one keeps its extra days.
  return {
    date,
    end_date: minutes > MAX_OVERNIGHT_MINUTES ? oneDay(addCalendarDays(date, extraDays)) : undefined,
    start_time,
    end_time: change.end_time,
  }
}
