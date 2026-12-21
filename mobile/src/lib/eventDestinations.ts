/**
 * Where a new event is written, beyond ScholarCal itself.
 *
 * `/api/events` has always accepted these and the web editor has always
 * offered the choice — the mobile sheet simply never asked, so every event
 * made on a phone stayed inside ScholarCal and never appeared in the Google or
 * Outlook calendar the person actually lives in.
 *
 * The two kinds of destination are not symmetric, and that asymmetry is the
 * reason this file exists rather than a list of ids in the component:
 *
 *   - **External calendars** (Google, Outlook, CalDAV) are replicas. An event
 *     can be mirrored into as many as the API's `target_calendar_ids` allows.
 *   - **Shared ScholarCal calendars** are where the event *lives*. The first
 *     chosen is its home — `user_events.shared_calendar_id`, which decides who
 *     may edit it — and any others are links in `shared_calendar_events`, which
 *     grant visibility only.
 *
 * Selecting nothing is a real answer: the event stays in ScholarCal alone.
 */

/** A row from `/api/unified/calendars` or `/api/calendars`, narrowed. */
export type UnifiedCalendar = {
  id: string
  name?: string | null
  provider?: string | null
  /** Provider replicas versus ScholarCal's own shared calendars. */
  source?: 'external' | 'shared'
  role?: 'owner' | 'editor' | 'viewer'
  writable?: boolean
  isWriteDefault?: boolean
  isPrimary?: boolean
}

export type DestinationOption = {
  id: string
  label: string
  kind: 'external' | 'shared'
}

/** What the sheet has chosen. Empty means ScholarCal only. */
export type DestinationSelection = {
  /** Provider calendars to mirror into. Any number. */
  calendarIds: string[]
  /**
   * Shared calendars the event appears on, in the order they were chosen.
   *
   * The first is the event's **home**: `user_events.shared_calendar_id`, which
   * decides who may edit it. The rest are links, which grant sight only. The
   * order is therefore meaningful and must not be sorted.
   */
  sharedCalendarIds: string[]
}

export const EMPTY_SELECTION: DestinationSelection = { calendarIds: [], sharedCalendarIds: [] }

const PROVIDER_LABELS: Record<string, string> = {
  google: 'Google',
  microsoft: 'Outlook',
  caldav: 'CalDAV',
}

function isShared(calendar: UnifiedCalendar): boolean {
  return calendar.source === 'shared'
}

/**
 * Every calendar worth offering, shared ones first.
 *
 * Only writable calendars appear: offering a read-only or disconnected one
 * means the save is rejected after the person chose it.
 */
export function destinationOptions(calendars: readonly UnifiedCalendar[]): DestinationOption[] {
  const options: DestinationOption[] = []
  for (const calendar of calendars) {
    if (!calendar.writable) continue
    const name = calendar.name?.trim() || 'Untitled calendar'
    if (isShared(calendar)) {
      options.push({ id: calendar.id, label: name, kind: 'shared' })
      continue
    }
    const provider = calendar.provider ? PROVIDER_LABELS[calendar.provider] : undefined
    // The provider rides in the label because two calendars are very often
    // both called "Calendar".
    options.push({ id: calendar.id, label: provider ? `${name} (${provider})` : name, kind: 'external' })
  }
  // Shared calendars first: they decide where the event lives, which is a
  // bigger choice than which provider it is copied to.
  return options.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'shared' ? -1 : 1))
}

/**
 * What to preselect.
 *
 * The account's write-default wins, then its primary — never merely the first
 * writable calendar, which on a multi-connection account is whichever sorted
 * first. Shared calendars are never preselected: moving an event out of the
 * person's own calendar is not a thing to do without being asked.
 */
export function defaultSelection(calendars: readonly UnifiedCalendar[]): DestinationSelection {
  const external = calendars.filter((calendar) => calendar.writable && !isShared(calendar))
  const chosen = external.find((calendar) => calendar.isWriteDefault)
    ?? external.find((calendar) => calendar.isPrimary)
  return { calendarIds: chosen ? [chosen.id] : [], sharedCalendarIds: [] }
}

/**
 * Turns one option on or off.
 *
 * Shared calendars append rather than replace, and the order is kept: the first
 * one chosen becomes the event's home. Turning the home off promotes whichever
 * is next, so an event with any shared calendar always has one.
 */
export function toggleDestination(
  selection: DestinationSelection,
  option: DestinationOption,
): DestinationSelection {
  if (option.kind === 'shared') {
    const on = selection.sharedCalendarIds.includes(option.id)
    return {
      ...selection,
      sharedCalendarIds: on
        ? selection.sharedCalendarIds.filter((id) => id !== option.id)
        : [...selection.sharedCalendarIds, option.id],
    }
  }
  const on = selection.calendarIds.includes(option.id)
  return {
    ...selection,
    calendarIds: on
      ? selection.calendarIds.filter((id) => id !== option.id)
      : [...selection.calendarIds, option.id],
  }
}

export function isSelected(selection: DestinationSelection, option: DestinationOption): boolean {
  return option.kind === 'shared'
    ? selection.sharedCalendarIds.includes(option.id)
    : selection.calendarIds.includes(option.id)
}

/**
 * The request fields for a selection. Nothing chosen sends nothing.
 *
 * The first shared calendar is the home and the rest are links, which is the
 * shape `/api/events` takes: one `shared_calendar_id`, then any number of
 * `shared_calendar_ids`.
 *
 * An event with a shared home is never copied to Google or Outlook — the route
 * only creates provider replicas for personal events — so provider calendars
 * are not sent alongside one rather than being sent and silently ignored.
 */
export function destinationPayload(selection: DestinationSelection): {
  shared_calendar_id?: string
  shared_calendar_ids?: string[]
  target_calendar_ids: string[]
  scholarcal_only?: true
} {
  const [home, ...links] = selection.sharedCalendarIds
  const targets = home ? [] : selection.calendarIds
  return {
    ...(home ? { shared_calendar_id: home } : {}),
    ...(links.length > 0 ? { shared_calendar_ids: links } : {}),
    target_calendar_ids: targets,
    // An empty list alone means "my saved defaults" to /api/events; nothing
    // ticked in the picker means ScholarCal only, so say that explicitly.
    ...(!home && targets.length === 0 ? { scholarcal_only: true as const } : {}),
  }
}

/** One line under the list saying where the event will end up. */
export function destinationSummary(
  selection: DestinationSelection,
  options: readonly DestinationOption[],
): string {
  const chosen = options.filter((option) => isSelected(selection, option))
  if (chosen.length === 0) return 'Saved to ScholarCal only.'
  const shared = chosen.filter((option) => option.kind === 'shared').map((option) => option.label)
  const external = chosen.filter((option) => option.kind === 'external').map((option) => option.label)
  if (shared.length === 0 || external.length === 0) return `Also saved to ${[...shared, ...external].join(', ')}.`
  // Matches destinationPayload: a shared event is not copied to providers.
  return `Also saved to ${shared.join(', ')}. Shared calendar events are not copied to ${external.join(', ')}.`
}
