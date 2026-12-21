/**
 * Which of the owner's events the Ask ScholarCal assistant is shown.
 *
 * Spec: MASTER_SPEC.md section 4.1, AST-005 and AST-013. The list is capped, so
 * "the nearest events" alone leaves out a day two weeks away on a busy
 * calendar. Each `EventSelector` adds one reason an event is worth showing; a
 * new reason is a new selector, not an edit to the others.
 */

export type AssistantEventRow = {
  id: string
  title: string
  start_time: string
  end_time: string
  all_day?: boolean | null
  location?: string | null
  source?: string | null
  shared_calendar_id?: string | null
  /**
   * True for an event that lives only in a connected Google, Outlook or Canvas
   * calendar (AST-016). The assistant can talk about it but not change it.
   */
  view_only?: boolean
}

/** A stretch of the calendar: `startIso` inclusive, `endIso` exclusive. */
export type EventSpan = {
  startIso: string
  endIso: string
  /** How the stretch reads to the owner: "Wed, Dec 16, 2026", "December 2026". */
  label: string
  singleDay: boolean
}

/** A stretch the owner named, and whether every event in it was loaded. */
export type SpanCoverage = {
  span: EventSpan
  /** False when the cap was reached, so later events in the span may be missing. */
  complete: boolean
  /** How many events were loaded for the span. */
  count: number
  /** Start of the last loaded event; set only when `complete` is false. */
  loadedThroughIso?: string
}

/** A word from the owner's message to look for in event titles. */
export type TitleTerm = {
  /** SQL `ILIKE` pattern. Only letters, digits and `%`. */
  pattern: string
  /** Higher for words that name one thing (a course code) than for general ones. */
  weight: number
}

export type EventContextRequest = {
  /** The owner's words for this turn. */
  text: string
  now: Date
  /** The owner's IANA timezone. */
  timezone: string
}

export type EventSelection = {
  events: AssistantEventRow[]
  coverage: SpanCoverage[]
}

/** One reason an event is shown to the assistant. */
export interface EventSelector {
  select(request: EventContextRequest): Promise<EventSelection>
}

/**
 * The reads the selectors need. Implemented over Supabase for the route and
 * over an in-memory list in tests; selectors never see a query builder.
 */
export interface AssistantEventReader {
  /** The next events from `now` and the most recent ones before it (AST-005). */
  nearby(now: Date): Promise<AssistantEventRow[]>
  /**
   * Events that take up any part of the span, earliest first: one that began
   * before it and is still going (a trip, an overnight shift) is included.
   */
  overlapping(span: Pick<EventSpan, 'startIso' | 'endIso'>, limit: number): Promise<AssistantEventRow[]>
  /** Events inside the span whose title matches any of the patterns, earliest first. */
  titled(patterns: readonly string[], span: Pick<EventSpan, 'startIso' | 'endIso'>, limit: number): Promise<AssistantEventRow[]>
}
