/**
 * STD-008: what a flashcard says it is from.
 *
 * Meeting notes are often titled "Meeting — 11/3/2026": the headline arrived
 * after the note was named, or the summary never produced one. A card labeled
 * with that placeholder says nothing about what it covers, so a placeholder
 * title is replaced, in order, by the calendar event that was running when the
 * recording started (the owner named it, e.g. "MATH 221 Lecture"), the
 * AI's topic for the meeting (STD-009), the meeting summary's headline when it reads like a title, then the course. The
 * date stays on the label. Titles the owner typed are never replaced, and the
 * note itself is not renamed. Pure, so every surface labels cards the same.
 */
import { looksLikeHeadline } from '@/lib/meetings/meetingNoteDocument'

const PLACEHOLDER_TITLES: RegExp[] = [
  /^meeting(?: notes)?$/i,
  /^meeting\s*[—–-]?\s*\d/i,
  /^untitled(?: note)?$/i,
  /^(?:lecture|recording|class)\s*[—–-]?\s*\d/i,
  /^[\d/.\-\s,:apm]+$/i,
]

export function isPlaceholderTitle(title: string | null | undefined): boolean {
  const value = (title ?? '').trim()
  return value === '' || PLACEHOLDER_TITLES.some((pattern) => pattern.test(value))
}

export type CalendarSpan = { title: string; start: string; end: string; allDay?: boolean }

/**
 * The timed event that was running when the recording started (or starts
 * within 10 minutes after it), preferring the one that started closest.
 */
export function eventAt(events: CalendarSpan[], startedAt: string | null | undefined): CalendarSpan | null {
  const at = Date.parse(startedAt ?? '')
  if (!Number.isFinite(at)) return null
  const EARLY_MS = 10 * 60_000
  let best: { event: CalendarSpan; distance: number } | null = null
  for (const event of events) {
    if (event.allDay || isPlaceholderTitle(event.title)) continue
    const start = Date.parse(event.start)
    const end = Date.parse(event.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    if (start - EARLY_MS > at || end <= at) continue
    const distance = Math.abs(at - start)
    if (!best || distance < best.distance) best = { event, distance }
  }
  return best?.event ?? null
}

function shortDate(iso: string | null | undefined): string | null {
  const time = Date.parse(iso ?? '')
  if (!Number.isFinite(time)) return null
  const date = new Date(time)
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()}`
}

export function cardSourceLabel(input: {
  noteTitle: string | null | undefined
  eventTitle?: string | null
  /** STD-009: the AI's short topic for the meeting. */
  topic?: string | null
  headline?: string | null
  courseName?: string | null
  occurredAt?: string | null
}): string {
  const title = (input.noteTitle ?? '').trim()
  if (!isPlaceholderTitle(title)) return title
  const headline = (input.headline ?? '').trim()
  const subject = (input.eventTitle ?? '').trim()
    || (input.topic ?? '').trim()
    || (headline && looksLikeHeadline(headline) ? headline : '')
    || (input.courseName ?? '').trim()
  if (!subject) return title || 'Untitled note'
  // The placeholder usually carries the date already ("Meeting — 11/3/2026").
  const date = title.match(/\d{1,2}\/\d{1,2}\/\d{4}/)?.[0] ?? shortDate(input.occurredAt)
  return date && !subject.includes(date) ? `${subject} — ${date}` : subject
}
