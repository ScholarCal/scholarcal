/**
 * How the calendar moves between periods.
 *
 * vertical   — months stack in one continuous feed; week and day page with the
 *              arrows and scroll their hours up and down (the original layout).
 * horizontal — month, week, and day sit side by side; swipe or scroll sideways
 *              to reach the previous or next one.
 */
export const CALENDAR_SCROLL_DIRECTIONS = ['vertical', 'horizontal'] as const
export type CalendarScrollDirection = (typeof CALENDAR_SCROLL_DIRECTIONS)[number]

export const DEFAULT_CALENDAR_SCROLL_DIRECTION: CalendarScrollDirection = 'vertical'

/** Anything unknown (an older row, a typo) falls back to the original layout. */
export function parseCalendarScrollDirection(value: unknown): CalendarScrollDirection {
  return CALENDAR_SCROLL_DIRECTIONS.includes(value as CalendarScrollDirection)
    ? (value as CalendarScrollDirection)
    : DEFAULT_CALENDAR_SCROLL_DIRECTION
}
