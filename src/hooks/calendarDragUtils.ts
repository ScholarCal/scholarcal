/**
 * Pure utility functions for calendar drag-and-drop time computation.
 * No React dependencies — safe to import in tests.
 */

export interface DragEventData {
  eventId?: string
  taskId?: string
  dragKind?: 'event' | 'task'
  /** original start ISO string */
  startTime: string
  /** original end ISO string */
  endTime: string
}

export interface DropTargetData {
  /** The target date */
  date: Date
  /** The target hour (0–23) */
  hour: number
  /** The target minute (0 or 30) */
  minute: number
}

/**
 * Given original event times and a drop target, compute new start/end.
 * Preserves event duration.
 */
export function computeNewTimes(
  originalStart: string,
  originalEnd: string,
  targetDate: Date,
  targetHour: number,
  targetMinute: number,
): { newStart: string; newEnd: string } {
  const oldStart = new Date(originalStart)
  const oldEnd = new Date(originalEnd)
  const durationMs = oldEnd.getTime() - oldStart.getTime()

  const newStart = new Date(targetDate)
  newStart.setHours(targetHour, targetMinute, 0, 0)
  const newEnd = new Date(newStart.getTime() + durationMs)

  return {
    newStart: newStart.toISOString(),
    newEnd: newEnd.toISOString(),
  }
}

/**
 * For MonthView drag (date-only, no time change).
 * Shifts the event by the day difference, keeping the same time-of-day.
 */
export function computeNewTimesDateOnly(
  originalStart: string,
  originalEnd: string,
  targetDate: Date,
): { newStart: string; newEnd: string } {
  const oldStart = new Date(originalStart)
  const oldEnd = new Date(originalEnd)
  const durationMs = oldEnd.getTime() - oldStart.getTime()

  const newStart = new Date(targetDate)
  newStart.setHours(oldStart.getHours(), oldStart.getMinutes(), oldStart.getSeconds(), 0)
  const newEnd = new Date(newStart.getTime() + durationMs)

  return {
    newStart: newStart.toISOString(),
    newEnd: newEnd.toISOString(),
  }
}
