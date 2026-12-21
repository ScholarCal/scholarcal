import { PERSONAL_CALENDAR_ID } from '@/lib/sharedCalendars/destination'

/**
 * Which calendars a schedule import may be written to, and which one starts selected.
 *
 * `lib/sharedCalendars/destination.ts` already states the rule this exists to
 * enforce on the client: "Visibility is deliberately absent from this API: eye
 * toggles are view state, never an instruction about where new data should be
 * written." The sidebar's destination picker broke that rule — it ran its
 * options through `filterToVisibleCalendars`, so hiding a calendar from the grid
 * also removed it as a place you could import into.
 *
 * For anyone who had toggled their personal calendar off to look at a shared one,
 * Personal vanished from the picker entirely. Nothing could then be selected, and
 * because the upload button is gated on having a selection, it stayed greyed out
 * with no way to un-grey it and nothing on screen explaining why.
 *
 * Two questions live here, deliberately separated. What may be *shown* includes
 * read-only calendars, so a viewer can see why they cannot pick one. What may be
 * *written to* excludes them, and that narrower set is what defaulting and
 * readiness are computed from — a distinction the previous single filtered list
 * could not express.
 */

export type CalendarDestinationRole = 'personal' | 'owner' | 'editor' | 'viewer'

export type CalendarDestinationOption = {
  id: string
  name: string
  role: CalendarDestinationRole
}

/** A role that can receive an import. Mirrors the server's `resolveWritableCalendarDestination`. */
export function isWritableRole(role: CalendarDestinationRole): boolean {
  return role !== 'viewer'
}

/**
 * Everything to list in the picker.
 *
 * Not filtered by eye-toggle visibility, which is the whole point. Read-only
 * calendars stay in so they can be shown disabled rather than silently missing.
 */
export function importDestinationOptions(
  calendars: readonly CalendarDestinationOption[],
): CalendarDestinationOption[] {
  return calendars.filter((calendar) => calendar.id.trim().length > 0)
}

/** The subset that can actually receive events. */
export function writableImportDestinations(
  calendars: readonly CalendarDestinationOption[],
): CalendarDestinationOption[] {
  return importDestinationOptions(calendars).filter((calendar) => isWritableRole(calendar.role))
}

/** True when this id names a calendar the import may be written to. */
export function isSelectableDestination(
  calendars: readonly CalendarDestinationOption[],
  calendarId: string,
): boolean {
  return writableImportDestinations(calendars).some((calendar) => calendar.id === calendarId)
}

/**
 * The destination to select, given whatever is selected now.
 *
 * A valid current choice is always kept — re-resolving must never move an import
 * the user has already aimed somewhere. Otherwise this falls closed to Personal,
 * which `MASTER_SPEC` ACX-004 requires of an ambiguous write target: ambiguity
 * resolves to the owner's private calendar and never to a shared one.
 *
 * Only when Personal is genuinely absent does it take the first writable
 * calendar, and an empty string when nothing at all can be written to — the one
 * case where the upload button should still be disabled.
 */
export function resolveDefaultDestinationId(
  calendars: readonly CalendarDestinationOption[],
  currentId: string,
): string {
  const writable = writableImportDestinations(calendars)
  if (writable.some((calendar) => calendar.id === currentId)) return currentId

  const personal = writable.find((calendar) => calendar.id === PERSONAL_CALENDAR_ID)
  if (personal) return personal.id

  return writable[0]?.id ?? ''
}

/** The parenthetical shown after a calendar's name in the picker. */
export function describeDestinationRole(role: CalendarDestinationRole): string {
  if (role === 'personal') return ' (Personal)'
  if (role === 'viewer') return ' (Shared · view only)'
  return ' (Shared)'
}
