/**
 * Moving between calendar periods: the header arrows, the keyboard, and the
 * horizontal pager all go through here, so "next month" means one thing.
 *
 * Pure so the date edge cases are tested rather than discovered: the old inline
 * `setMonth(getMonth() + 1)` sent January 31 to March 3.
 */

export type CalendarPeriodView = 'month' | 'week' | 'day'

function daysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate()
}

/** The same moment shifted by `delta` periods of `view`. Months clamp the day. */
export function shiftCalendarPeriod(view: CalendarPeriodView, date: Date, delta: number): Date {
  const next = new Date(date)
  if (view === 'month') {
    const target = new Date(date.getFullYear(), date.getMonth() + delta, 1)
    next.setFullYear(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), daysInMonth(target.getFullYear(), target.getMonth())))
    return next
  }
  next.setDate(next.getDate() + delta * (view === 'week' ? 7 : 1))
  return next
}

/** The week containing `date`, starting on `weekStartsOn` (0 = Sunday). */
export function weekRange(date: Date, weekStartsOn = 0): { start: Date; end: Date } {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  start.setDate(start.getDate() - ((start.getDay() - weekStartsOn + 7) % 7))
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  return { start, end }
}

/** What the header shows for the current period, e.g. "August 2026" or "Sep 13 – 19, 2026". */
export function calendarPeriodLabel(
  view: CalendarPeriodView,
  selectedDate: Date,
  visibleMonth: Date,
  locale?: string,
): string {
  if (view === 'day') {
    return selectedDate.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
  }
  if (view === 'week') {
    const { start, end } = weekRange(selectedDate)
    const startMonth = start.toLocaleDateString(locale, { month: 'short' })
    if (start.getMonth() === end.getMonth()) {
      return `${startMonth} ${start.getDate()} – ${end.getDate()}, ${end.getFullYear()}`
    }
    return `${startMonth} ${start.getDate()} – ${end.toLocaleDateString(locale, { month: 'short' })} ${end.getDate()}, ${end.getFullYear()}`
  }
  return visibleMonth.toLocaleString(locale, { month: 'long', year: 'numeric' })
}

/**
 * Which page a horizontal pager came to rest on, relative to the centre page.
 * The strip is [previous, current, next] so the centre sits at one page width;
 * anything within a third of a page of centre counts as staying put.
 */
export function settledPageOffset(scrollLeft: number, pageWidth: number): -1 | 0 | 1 {
  if (pageWidth <= 0) return 0
  const pages = scrollLeft / pageWidth - 1
  if (pages <= -2 / 3) return -1
  if (pages >= 2 / 3) return 1
  return 0
}
