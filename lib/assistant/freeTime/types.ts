/**
 * The open time the Ask ScholarCal assistant is shown.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-015. Open time is no longer only the
 * coming week: it covers the days nearest to now and every day or period the
 * owner named, however far ahead. Where the busy time comes from is a
 * `BusySpanSource`; a new calendar to respect is a new source, not an edit to
 * the finder.
 */

import type { BusySpan, FreeWindow } from '@/lib/scheduling/freeWindows'

/** Something that knows when the owner is busy. */
export interface BusySpanSource {
  /** Everything that takes up any part of `startIso` (inclusive) to `endIso` (exclusive). */
  busyBetween(startIso: string, endIso: string): Promise<BusySpan[]>
}

/** The hours the owner can be scheduled in, from their preferences. */
export type SchedulableHours = {
  bufferMinutes: number
  dayStartHour: number
  dayEndHour: number
}

export type FreeTimeRequest = {
  /** The owner's words, read for the days and periods they name. */
  text: string
  now: Date
  /** The owner's IANA timezone. */
  timezone: string
  hours: SchedulableHours
}

/** The open time in one stretch of the calendar. */
export type FreeTimeSection = {
  /** How the stretch reads to the owner: "Next 14 days", "December 2026". */
  label: string
  windows: FreeWindow[]
  /** False when the cap was reached, so later open time in the stretch is not listed. */
  complete: boolean
}
