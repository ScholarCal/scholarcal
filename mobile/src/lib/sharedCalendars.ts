/**
 * Shared calendars on mobile.
 *
 * Desktop has had these since the beginning; the phone had no reference to them
 * at all, so a calendar shared with someone was invisible and could not be
 * hidden. This is the read half of src/components/SharedCalendarsSidebar.tsx:
 * list what the owner belongs to, and choose which ones draw on the calendar.
 *
 * Visibility is a local display preference, deliberately not synced to the
 * server. Hiding a calendar on your phone should not hide it on your laptop,
 * and it must never be mistaken for an authorization signal: the assistant's
 * read scope is decided by the write target, never by what is toggled on
 * (MASTER_SPEC ACX-001).
 */

import { apiJson, patchJson, postJson } from './api'

/** Sentinel for the owner's own events, mirroring the desktop constant. */
export const PERSONAL_CALENDAR_ID = 'personal'

export type SharedCalendarRole = 'owner' | 'editor' | 'viewer'

/** Set by the `calendar_type` column added in migration 20260722100000. */
export type SharedCalendarType = 'personal' | 'collaborative' | 'work'

export type SharedCalendar = {
  id: string
  name: string
  color: string
  role: SharedCalendarRole
  calendar_type?: SharedCalendarType | null
}

const VISIBILITY_STORAGE_KEY = 'scholarcal.mobile.hiddenCalendarIds'

/**
 * Visibility now has two editors — the bar above the tab strip and the Settings
 * list — so writes are published rather than merely stored. Screens subscribe
 * instead of polling, which is what lets a toggle in the bar redraw the
 * calendar underneath it immediately.
 */
const VISIBILITY_CHANGED_EVENT = 'scholarcal:calendars-changed'

export async function fetchSharedCalendars(): Promise<SharedCalendar[]> {
  const body = await apiJson<{ calendars?: SharedCalendar[] }>('/api/calendars')
  return Array.isArray(body.calendars) ? body.calendars : []
}

/**
 * The write half, added so a calendar can be shared from the phone at all.
 *
 * Every route below authenticates with the bearer token the app already sends.
 * They were cookie-only until now, which is why none of this existed.
 */

export async function createSharedCalendar(input: {
  name: string
  color?: string
  description?: string
}): Promise<SharedCalendar> {
  const body = await postJson<{ calendar: SharedCalendar }>('/api/calendars', {
    name: input.name.trim(),
    ...(input.color ? { color: input.color } : {}),
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
    // Anything shared with another person is collaborative by definition; the
    // other types describe calendars that are never shared.
    calendar_type: 'collaborative',
    // Members see the calendar's own events, not the owner's personal ones,
    // unless the owner turns that on deliberately.
    default_member_visibility: false,
  })
  // POST /api/calendars returns the bare row, which has no role. The caller
  // just created it, so they own it; without this the sharing sheet that opens
  // next treats them as a viewer and hides the invite controls.
  return { ...body.calendar, role: 'owner' }
}

export type InvitationResult = {
  invitation?: { join_url?: string | null; role?: string | null; invited_email?: string | null } | null
  delivery?: { status?: string | null } | null
}

export async function inviteToCalendar(
  calendarId: string,
  input: { kind: 'email'; email: string; role: 'editor' | 'viewer' }
    | { kind: 'link'; role: 'editor' | 'viewer' },
): Promise<InvitationResult> {
  return postJson<InvitationResult>(`/api/calendars/${encodeURIComponent(calendarId)}/invite`, input)
}

export type CalendarRosterResponse = {
  members?: Array<{ kind?: string; userId?: string; email?: string; role?: string; isOwner?: boolean; isSelf?: boolean; acceptedAt?: string | null }>
  invitations?: Array<{ kind?: string; id?: string; email?: string | null; role?: string; isOpenLink?: boolean }>
  viewerIsOwner?: boolean
}

export async function fetchCalendarRoster(calendarId: string): Promise<CalendarRosterResponse> {
  return apiJson<CalendarRosterResponse>(`/api/calendars/${encodeURIComponent(calendarId)}/members`)
}

/** Removes somebody. Omitting userId leaves the calendar yourself. */
export async function removeCalendarMember(calendarId: string, userId?: string): Promise<void> {
  const query = userId ? `?userId=${encodeURIComponent(userId)}` : ''
  await apiJson(`/api/calendars/${encodeURIComponent(calendarId)}/members${query}`, { method: 'DELETE' })
}

export async function setCalendarMemberRole(
  calendarId: string,
  userId: string,
  role: 'editor' | 'viewer',
): Promise<void> {
  await patchJson(`/api/calendars/${encodeURIComponent(calendarId)}/members`, { userId, role })
}

/** Withdraws an invitation that has not been accepted. */
export async function revokeCalendarInvitation(calendarId: string, invitationId: string): Promise<void> {
  await apiJson(
    `/api/calendars/${encodeURIComponent(calendarId)}/invite?invitationId=${encodeURIComponent(invitationId)}`,
    { method: 'DELETE' },
  )
}

/**
 * Hidden ids are stored rather than visible ones so a newly shared calendar
 * appears by default. Storing the visible set would silently hide anything the
 * device had not seen before, which reads as "the share did not work".
 */
export function readHiddenCalendarIds(storage: Pick<Storage, 'getItem'> = localStorage): Set<string> {
  try {
    const raw = storage.getItem(VISIBILITY_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [])
  } catch {
    // Corrupt or unavailable storage must not blank the calendar.
    return new Set()
  }
}

export function writeHiddenCalendarIds(
  hidden: ReadonlySet<string>,
  storage: Pick<Storage, 'setItem'> = localStorage,
): void {
  try {
    storage.setItem(VISIBILITY_STORAGE_KEY, JSON.stringify([...hidden]))
  } catch {
    // A full or disabled store is not worth failing a toggle over.
  }
}

export function toggleCalendarHidden(
  hidden: ReadonlySet<string>,
  calendarId: string,
): Set<string> {
  const next = new Set(hidden)
  if (next.has(calendarId)) next.delete(calendarId)
  else next.add(calendarId)
  return next
}

/**
 * Persist and announce in one step. Every visibility editor calls this rather
 * than `writeHiddenCalendarIds`, so no surface can save a change that other
 * surfaces never hear about.
 *
 * `storage` and `events` are injectable for the same reason the readers are:
 * the suite runs under the node environment, with no DOM globals.
 */
export function publishHiddenCalendarIds(
  hidden: ReadonlySet<string>,
  deps: {
    storage?: Pick<Storage, 'setItem'>
    events?: Pick<EventTarget, 'dispatchEvent'>
  } = {},
): void {
  writeHiddenCalendarIds(hidden, deps.storage ?? localStorage)
  ;(deps.events ?? window).dispatchEvent(new Event(VISIBILITY_CHANGED_EVENT))
}

/** Returns an unsubscribe function, for use from a React effect. */
export function subscribeToHiddenCalendarIds(
  listener: () => void,
  events: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> = window,
): () => void {
  events.addEventListener(VISIBILITY_CHANGED_EVENT, listener)
  return () => events.removeEventListener(VISIBILITY_CHANGED_EVENT, listener)
}

/** An event with the only field this module cares about. */
export type CalendarScopedEvent = { shared_calendar_id?: string | null }

/**
 * Whether an event should be drawn.
 *
 * An event with no shared calendar belongs to the owner personally, so it is
 * governed by the personal sentinel rather than by any shared calendar's
 * toggle.
 */
export function isEventVisible(
  event: CalendarScopedEvent,
  hidden: ReadonlySet<string>,
): boolean {
  const calendarId = event.shared_calendar_id ?? PERSONAL_CALENDAR_ID
  return !hidden.has(calendarId)
}

export function filterVisibleEvents<T extends CalendarScopedEvent>(
  events: readonly T[],
  hidden: ReadonlySet<string>,
): T[] {
  return events.filter((event) => isEventVisible(event, hidden))
}
