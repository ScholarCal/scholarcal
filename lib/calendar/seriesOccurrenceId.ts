/**
 * The id the calendar feed gives a generated occurrence of a series with no
 * end: the stored event's id plus the occurrence's local date.
 *
 * It is the same for a given occurrence whatever dates are being viewed, so a
 * client may cache by id, and a route handed one can find the stored event.
 */
export type SeriesOccurrenceRef = { rootId: string; date: string }

const OCCURRENCE_ID = /^(.+):(\d{4}-\d{2}-\d{2})$/

export function seriesOccurrenceId(rootId: string, date: string): string {
  return `${rootId}:${date}`
}

export function parseSeriesOccurrenceId(value: unknown): SeriesOccurrenceRef | null {
  if (typeof value !== 'string') return null
  const match = OCCURRENCE_ID.exec(value)
  return match ? { rootId: match[1], date: match[2] } : null
}

/** The stored event an id refers to: itself, or the series behind an occurrence id. */
export function storedEventId(id: string): string {
  return parseSeriesOccurrenceId(id)?.rootId ?? id
}
