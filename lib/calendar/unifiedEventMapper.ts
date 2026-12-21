import type { Event } from '@/types/event'

/**
 * One conversion from a `/api/unified/events` row into the client `Event`.
 *
 * There were five of these — MonthView, WeekView, DayView, EventsPanel and the
 * dashboard each declared their own `UnifiedEvent` type and hand-wrote their own
 * mapping of the same response. Each dropped a different subset of the fields,
 * and every one of them ended in an `as Event` cast, so nothing ever complained
 * about what went missing.
 *
 * What that cost: MonthView's copy omitted `location` entirely. An event opened
 * from the month grid reached the edit modal with no location on it, so the field
 * rendered empty and saving the form wrote that emptiness back. The same event
 * opened from the right sidebar showed its location correctly, because
 * EventsPanel's copy of the mapping happened to include the field.
 *
 * A field is now added in one place or nowhere. `UnifiedApiEvent` describes what
 * the route actually returns, `toClientEvent` is the only translation, and
 * neither uses a cast — so dropping a field is a type error rather than a
 * silently blank input.
 */

export type UnifiedApiEvent = {
  id: string
  provider?: 'canvas' | 'google' | 'local' | 'microsoft'
  title: string
  description?: string | null
  location?: string | null
  start_time: string
  end_time: string
  all_day?: boolean | null
  status?: string | null
  color?: string | null
  tags?: string[] | null
  source_type?: string | null
  source_type_label?: string | null
  course_context_code?: string | null
  course_name?: string | null
  completion_state?: 'completed' | 'pending' | null
  submission_state?: 'submitted' | 'missing' | 'graded' | null
  kind?: 'event' | 'task_block' | null
  task_id?: string | null
  shared_calendar_id?: string | null
  shared_calendar_name?: string | null
  shared_calendar_role?: 'owner' | 'editor' | 'viewer' | null
  is_read_only?: boolean
  is_shared_personal?: boolean
  creator_initials?: string | null
  creator_name?: string | null
  owned_user_event_id?: string | null
  conference_type?: 'meet' | 'teams' | 'zoom' | 'none' | null
  conference_link?: string | null
  conference_id?: string | null
}

export type UnifiedEventsResponse = { events?: UnifiedApiEvent[] }

/** Provider tags belong to the feed, not to anything a person should read. */
export function stripProviderPrefix(title: string): string {
  return title.replace(/^\[(canvas|google|local|microsoft)\]\s*/i, '').trim()
}

/** Drops null and undefined so an absent field stays absent rather than becoming null. */
function present<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined
}

export type ToClientEventOptions = {
  /** The signed-in user, which the feed does not repeat on every row. */
  userId?: string
  /** Shared-calendar colour, which wins over the event's own when set. */
  colorOverride?: string | null
}

export function toClientEvent(
  event: UnifiedApiEvent,
  options: ToClientEventOptions = {},
): Event {
  const color = options.colorOverride ?? event.color

  const mapped: Event = {
    id: event.id,
    title: stripProviderPrefix(event.title),
    start_time: event.start_time,
    end_time: event.end_time,
    user_id: options.userId ?? '',
    // The feed reports lifecycle state; the client treats anything live as
    // scheduled, which is what every one of the five copies already did.
    status: 'scheduled',
    all_day: event.all_day ?? false,
  }

  if (present(event.description)) mapped.description = event.description
  if (present(event.tags)) mapped.tags = event.tags
  if (present(event.location)) mapped.location = event.location
  if (present(color)) mapped.color = color
  if (present(event.provider)) mapped.provider = event.provider
  if (present(event.source_type)) mapped.source_type = event.source_type
  if (present(event.source_type_label)) mapped.source_type_label = event.source_type_label
  if (present(event.course_context_code)) mapped.course_context_code = event.course_context_code
  if (present(event.course_name)) mapped.course_name = event.course_name
  if (present(event.completion_state)) mapped.completion_state = event.completion_state
  if (present(event.submission_state)) mapped.submission_state = event.submission_state
  if (present(event.kind)) mapped.kind = event.kind
  if (event.task_id !== undefined) mapped.task_id = event.task_id
  if (event.shared_calendar_id !== undefined) mapped.shared_calendar_id = event.shared_calendar_id
  if (event.shared_calendar_name !== undefined) mapped.shared_calendar_name = event.shared_calendar_name
  if (event.shared_calendar_role !== undefined) mapped.shared_calendar_role = event.shared_calendar_role
  if (event.is_read_only !== undefined) mapped.is_read_only = event.is_read_only
  if (event.is_shared_personal !== undefined) mapped.is_shared_personal = event.is_shared_personal
  if (event.creator_initials !== undefined) mapped.creator_initials = event.creator_initials
  if (event.creator_name !== undefined) mapped.creator_name = event.creator_name
  if (event.owned_user_event_id !== undefined) mapped.owned_user_event_id = event.owned_user_event_id
  if (event.conference_type !== undefined) mapped.conference_type = event.conference_type
  if (event.conference_link !== undefined) mapped.conference_link = event.conference_link
  if (event.conference_id !== undefined) mapped.conference_id = event.conference_id

  return mapped
}

export function toClientEvents(
  events: readonly UnifiedApiEvent[] | undefined,
  options: ToClientEventOptions | ((event: UnifiedApiEvent) => ToClientEventOptions) = {},
): Event[] {
  const resolve = typeof options === 'function' ? options : () => options
  return (events ?? []).map((event) => toClientEvent(event, resolve(event)))
}
