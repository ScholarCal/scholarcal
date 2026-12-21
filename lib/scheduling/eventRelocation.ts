import { PERSONAL_CALENDAR_ID } from '@/lib/sharedCalendars/destination'

/**
 * Moving events that already exist onto a different calendar.
 *
 * Nothing could do this. `eventMetadataUpdate` in lib/scheduling/schema.ts omits
 * `shared_calendar_id` — every other field is updatable, that one is not — so an
 * event's calendar was fixed at creation. The consequences showed up twice on
 * 2026-08-23: 39 events created through the assistant landed on a personal
 * calendar because the request never named a shared one, with no way to move
 * them afterwards; and a fall schedule imported twice ended up duplicated across
 * a personal and a shared calendar, with no way to relocate either copy.
 *
 * The rules that make a relocation safe live here rather than in a route, because
 * a bulk move is the kind of operation whose blast radius has to be inspectable
 * before it runs. `planRelocation` decides and explains; it writes nothing.
 *
 * Two rules matter more than the rest:
 *
 *  - Moving an event onto a shared calendar publishes it to that calendar's
 *    members. It is a disclosure, not a reorganisation, so the plan states
 *    exactly what becomes visible and to whom, and MASTER_SPEC section 3 already
 *    requires a bulk mutation be confirmed separately.
 *  - Only the owner's own events move. Relocating somebody else's event off a
 *    shared calendar would remove it from under them.
 */

export type RelocatableEvent = {
  id: string
  user_id: string
  title: string
  start_time: string
  shared_calendar_id: string | null
  source?: string | null
  status?: string | null
}

export type RelocationDestination = {
  /** `personal`, or a shared calendar's id. */
  id: string
  name: string
  role: 'personal' | 'owner' | 'editor' | 'viewer'
}

export type RelocationSelection = {
  /** Restrict to events created by this import source, e.g. `schedule_upload_ai`. */
  source?: string | null
  /** Restrict to events currently on this calendar; `personal` for the private one. */
  fromCalendarId?: string | null
  /** Case-insensitive substring of the title. */
  titleContains?: string | null
  /** Inclusive ISO bounds on start_time. */
  startsOnOrAfter?: string | null
  startsBefore?: string | null
  /** Explicit ids, which override every other filter when given. */
  eventIds?: readonly string[]
}

export type RelocationRefusal = {
  code: 'DESTINATION_READ_ONLY' | 'NO_MATCHING_EVENTS' | 'NOTHING_TO_MOVE' | 'NO_SELECTION'
  message: string
}

export type RelocationPlan = {
  destination: RelocationDestination
  /** Events that will move. */
  moving: RelocatableEvent[]
  /** Matched the selection but are already on the destination. */
  alreadyThere: RelocatableEvent[]
  /** Matched but belong to somebody else, so they are left alone. */
  notOwned: RelocatableEvent[]
  /** True when this publishes previously private events to other people. */
  publishesToOthers: boolean
  /** A sentence the user confirms against. */
  summary: string
}

export type RelocationResult =
  | { ok: true; plan: RelocationPlan }
  | { ok: false; refusal: RelocationRefusal }

const TERMINAL_STATUSES = new Set(['cancelled', 'canceled'])

/** `personal` and SQL NULL are the same calendar; normalise before comparing. */
export function normalizeCalendarId(calendarId: string | null | undefined): string {
  if (!calendarId || calendarId === PERSONAL_CALENDAR_ID) return PERSONAL_CALENDAR_ID
  return calendarId
}

function hasAnyFilter(selection: RelocationSelection): boolean {
  if (selection.eventIds && selection.eventIds.length > 0) return true
  return Boolean(
    selection.source
    || selection.fromCalendarId
    || selection.titleContains
    || selection.startsOnOrAfter
    || selection.startsBefore,
  )
}

/** Does this event match the selection? */
export function matchesSelection(event: RelocatableEvent, selection: RelocationSelection): boolean {
  if (selection.eventIds && selection.eventIds.length > 0) {
    return selection.eventIds.includes(event.id)
  }

  if (selection.source && event.source !== selection.source) return false

  if (selection.fromCalendarId
    && normalizeCalendarId(event.shared_calendar_id) !== normalizeCalendarId(selection.fromCalendarId)) {
    return false
  }

  if (selection.titleContains
    && !event.title.toLowerCase().includes(selection.titleContains.toLowerCase())) {
    return false
  }

  if (selection.startsOnOrAfter && event.start_time < selection.startsOnOrAfter) return false
  if (selection.startsBefore && event.start_time >= selection.startsBefore) return false

  return true
}

function describe(plan: Omit<RelocationPlan, 'summary'>): string {
  const count = plan.moving.length
  const noun = count === 1 ? 'event' : 'events'
  const where = plan.destination.role === 'personal'
    ? 'your personal calendar'
    : `“${plan.destination.name}”`

  const parts = [`Move ${count} ${noun} to ${where}.`]

  if (plan.publishesToOthers) {
    // The part a user must actually weigh before confirming.
    parts.push(`Everyone on “${plan.destination.name}” will be able to see them.`)
  }
  if (plan.alreadyThere.length > 0) {
    parts.push(`${plan.alreadyThere.length} already there and will be left alone.`)
  }
  if (plan.notOwned.length > 0) {
    parts.push(`${plan.notOwned.length} belong to someone else and will not be touched.`)
  }

  return parts.join(' ')
}

/**
 * Work out what a relocation would do, without doing it.
 */
export function planRelocation(input: {
  userId: string
  destination: RelocationDestination
  selection: RelocationSelection
  candidates: readonly RelocatableEvent[]
}): RelocationResult {
  const { userId, destination, selection, candidates } = input

  if (destination.role === 'viewer') {
    return {
      ok: false,
      refusal: {
        code: 'DESTINATION_READ_ONLY',
        message: `You can view “${destination.name}” but not add events to it. Nothing was moved.`,
      },
    }
  }

  // An unfiltered relocation would sweep the owner's entire calendar. The caller
  // must say which events they mean.
  if (!hasAnyFilter(selection)) {
    return {
      ok: false,
      refusal: {
        code: 'NO_SELECTION',
        message: 'Say which events to move — for example an imported schedule, a title, or a date range. Nothing was moved.',
      },
    }
  }

  const matched = candidates.filter((event) => (
    !TERMINAL_STATUSES.has(event.status ?? '') && matchesSelection(event, selection)
  ))

  if (matched.length === 0) {
    return {
      ok: false,
      refusal: { code: 'NO_MATCHING_EVENTS', message: 'No events matched that. Nothing was moved.' },
    }
  }

  const destinationId = normalizeCalendarId(destination.id)
  const notOwned = matched.filter((event) => event.user_id !== userId)
  const owned = matched.filter((event) => event.user_id === userId)
  const alreadyThere = owned.filter((event) => normalizeCalendarId(event.shared_calendar_id) === destinationId)
  const moving = owned.filter((event) => normalizeCalendarId(event.shared_calendar_id) !== destinationId)

  if (moving.length === 0) {
    return {
      ok: false,
      refusal: {
        code: 'NOTHING_TO_MOVE',
        message: notOwned.length > 0 && alreadyThere.length === 0
          ? 'Those events belong to someone else, so they were not moved.'
          : 'Those events are already on that calendar. Nothing was moved.',
      },
    }
  }

  const publishesToOthers = destination.role !== 'personal'
    && moving.some((event) => normalizeCalendarId(event.shared_calendar_id) === PERSONAL_CALENDAR_ID)

  const partial: Omit<RelocationPlan, 'summary'> = {
    destination,
    moving,
    alreadyThere,
    notOwned,
    publishesToOthers,
  }

  return { ok: true, plan: { ...partial, summary: describe(partial) } }
}

/**
 * The value to write to `user_events.shared_calendar_id`.
 *
 * Personal is NULL in the column, not the string `personal`; writing the string
 * would produce a row pointing at a shared calendar that does not exist.
 */
export function destinationColumnValue(destination: RelocationDestination): string | null {
  return normalizeCalendarId(destination.id) === PERSONAL_CALENDAR_ID ? null : destination.id
}
