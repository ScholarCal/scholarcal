/**
 * Access checks shared by event assignments (ORG-004), work status (ORG-005)
 * and move notices (ORG-006).
 *
 * Every function takes a service-role client and filters by the caller
 * explicitly (API-001): RLS is never relied on here.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OrgDb = any

export type CalendarRole = 'owner' | 'editor' | 'viewer'

export type OrgEvent = {
  id: string
  user_id: string
  title: string | null
  start_time: string
  end_time: string
  all_day?: boolean | null
  status?: string | null
  shared_calendar_id: string | null
}

export type OrgEventContext = {
  event: OrgEvent
  /** Organization that owns the event's shared calendar, or null for personal / plain shared events. */
  organizationId: string | null
  /** The caller's role on the event's shared calendar (owner of a personal event counts as 'owner'). */
  calendarRole: CalendarRole | null
  /** Accepted member of the event's organization. */
  orgMember: boolean
  canRead: boolean
  /** May edit the event: owner/editor of its calendar, or owner of a personal event. */
  canEdit: boolean
}

export class AssignmentError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'AssignmentError'
  }
}

const EVENT_COLUMNS = 'id,user_id,title,start_time,end_time,all_day,status,shared_calendar_id'

export async function isAcceptedOrgMember(db: OrgDb, organizationId: string, userId: string): Promise<boolean> {
  const { data, error } = await db
    .from('organization_members')
    .select('user_id')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .not('accepted_at', 'is', null)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return Boolean(data)
}

async function calendarRole(db: OrgDb, calendar: { id: string; owner_id: string }, userId: string): Promise<CalendarRole | null> {
  if (calendar.owner_id === userId) return 'owner'
  const { data, error } = await db
    .from('shared_calendar_members')
    .select('role')
    .eq('calendar_id', calendar.id)
    .eq('user_id', userId)
    .not('accepted_at', 'is', null)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const role = data?.role
  return role === 'owner' || role === 'editor' || role === 'viewer' ? role : null
}

/**
 * Loads an event and the caller's rights on it. Returns null when the event
 * does not exist or the caller may not see it (callers answer 404 either way,
 * so an id is never confirmed to an outsider).
 */
export async function loadOrgEventContext(db: OrgDb, userId: string, eventId: string): Promise<OrgEventContext | null> {
  const { data: event, error } = await db.from('user_events').select(EVENT_COLUMNS).eq('id', eventId).maybeSingle()
  if (error) throw new Error(error.message)
  if (!event) return null
  const typed = event as OrgEvent

  if (!typed.shared_calendar_id) {
    if (typed.user_id !== userId) return null
    return { event: typed, organizationId: null, calendarRole: 'owner', orgMember: false, canRead: true, canEdit: true }
  }

  const { data: calendar, error: calendarError } = await db
    .from('shared_calendars')
    .select('id,owner_id,organization_id')
    .eq('id', typed.shared_calendar_id)
    .maybeSingle()
  if (calendarError) throw new Error(calendarError.message)
  if (!calendar) return null

  const role = await calendarRole(db, calendar, userId)
  const organizationId = (calendar.organization_id as string | null) ?? null
  const orgMember = organizationId ? await isAcceptedOrgMember(db, organizationId, userId) : false
  const canRead = role !== null || orgMember
  if (!canRead) return null
  return {
    event: typed,
    organizationId,
    calendarRole: role,
    orgMember,
    canRead,
    canEdit: role === 'owner' || role === 'editor',
  }
}

export async function requireOrgEventContext(db: OrgDb, userId: string, eventId: string): Promise<OrgEventContext> {
  const context = await loadOrgEventContext(db, userId, eventId)
  if (!context) throw new AssignmentError(404, 'EVENT_NOT_FOUND', 'Event not found')
  return context
}

type AuthUser = { email?: string | null; user_metadata?: Record<string, unknown> | null } | null

function nameFromAuthUser(user: AuthUser): string | null {
  if (!user) return null
  const metadata = user.user_metadata ?? {}
  const named = [metadata.full_name, metadata.name, metadata.display_name]
    .find((value) => typeof value === 'string' && value.trim().length > 0)
  if (typeof named === 'string') return named.trim()
  return user.email?.split('@')[0] || null
}

/** Display name for a user, best-effort. Never throws. */
export async function displayName(db: OrgDb, userId: string | null | undefined, fallback = 'A teammate'): Promise<string> {
  if (!userId) return fallback
  try {
    const { data } = await db.auth.admin.getUserById(userId)
    return nameFromAuthUser(data?.user ?? null) ?? fallback
  } catch {
    return fallback
  }
}

/** The user's IANA timezone from settings, or null when unknown. Never throws. */
export async function userTimezone(db: OrgDb, userId: string): Promise<string | null> {
  try {
    const { data } = await db.from('user_settings').select('timezone').eq('user_id', userId).maybeSingle()
    const zone = typeof data?.timezone === 'string' ? data.timezone.trim() : ''
    if (!zone) return null
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return zone
  } catch {
    return null
  }
}

/**
 * "Tue, Dec 22, 3:00 PM–4:00 PM EST" in the recipient's zone, or UTC ISO
 * ("2026-12-22T20:00:00.000Z") when their zone is unknown.
 */
export function formatEventTime(start: string, end: string | null, timezone: string | null): string {
  const startDate = new Date(start)
  if (Number.isNaN(startDate.getTime())) return start
  if (!timezone) return startDate.toISOString()
  try {
    const day = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', month: 'short', day: 'numeric' })
    const clock = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hour: 'numeric', minute: '2-digit' })
    const zone = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'short' })
      .formatToParts(startDate).find((part) => part.type === 'timeZoneName')?.value ?? timezone
    const endDate = end ? new Date(end) : null
    const tail = endDate && !Number.isNaN(endDate.getTime())
      ? (day.format(endDate) === day.format(startDate) ? `–${clock.format(endDate)}` : ` – ${day.format(endDate)}, ${clock.format(endDate)}`)
      : ''
    return `${day.format(startDate)}, ${clock.format(startDate)}${tail} ${zone}`
  } catch {
    return startDate.toISOString()
  }
}
