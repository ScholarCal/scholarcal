import { PERSONAL_CALENDAR_ID } from '@/lib/calendars/agentCalendars'
import { getSharedCalendarAccess, listAccessibleSharedCalendars } from '@/lib/sharedCalendars/access'

/**
 * Agent-facing event reads and calendar targeting (API-010).
 *
 * Callers hold a service-role client, so every query here filters by the
 * effective owner id or by a shared calendar the owner can access (API-001).
 */

export const AGENT_EVENT_COLUMNS = 'id,user_id,title,description,location,start_time,end_time,all_day,status,shared_calendar_id,recurrence_rule,is_recurring,parent_event_id,source,color,version,conference_link'

export type AgentEventView = {
  id: string
  calendar_id: string
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  all_day: boolean
  status: string
  recurrence_rule: string | null
  recurring_parent_id: string | null
  source: string | null
  color: string | null
  version: number
  conference_link: string | null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toAgentEventView(row: any): AgentEventView {
  return {
    id: row.id,
    calendar_id: row.shared_calendar_id ?? PERSONAL_CALENDAR_ID,
    title: row.title,
    description: row.description ?? null,
    location: row.location ?? null,
    start_time: row.start_time,
    end_time: row.end_time,
    all_day: Boolean(row.all_day),
    status: row.status,
    recurrence_rule: row.recurrence_rule ?? null,
    recurring_parent_id: row.parent_event_id ?? null,
    source: row.source ?? null,
    color: row.color ?? null,
    version: Number(row.version ?? 1),
    conference_link: row.conference_link ?? null,
  }
}

export type CalendarTarget =
  | { ok: true; sharedCalendarId: string | null }
  | { ok: false; status: 403 | 404; error: string; code: string }

/**
 * Resolve a public calendar_id into the user_events.shared_calendar_id value.
 * "personal" / null / undefined is the owner's Personal calendar. A shared
 * calendar the user cannot see is reported as not found (no existence leak);
 * one they can see but not write (viewer) is 403 when `forWrite`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function resolveCalendarTarget(db: any, userId: string, calendarId: string | null | undefined, forWrite: boolean): Promise<CalendarTarget> {
  if (calendarId == null || calendarId === PERSONAL_CALENDAR_ID) return { ok: true, sharedCalendarId: null }
  const access = await getSharedCalendarAccess(db, userId, calendarId)
  if (!access) return { ok: false, status: 404, error: 'Calendar not found', code: 'CALENDAR_NOT_FOUND' }
  if (forWrite && access.role !== 'owner' && access.role !== 'editor') {
    return { ok: false, status: 403, error: 'This calendar is read-only for you', code: 'CALENDAR_WRITE_FORBIDDEN' }
  }
  return { ok: true, sharedCalendarId: access.id }
}

export const MAX_LIST_RANGE_MS = 92 * 86_400_000
export const MAX_AGENT_EVENT_LIST = 1000

/**
 * Events overlapping [start, end) on the owner's Personal calendar and/or the
 * shared calendars they can access. Canceled events are excluded.
 */
export async function listAgentEvents(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  userId: string,
  options: { start: string; end: string; sharedCalendarId?: string | null; personalOnly?: boolean },
): Promise<{ events: AgentEventView[]; truncated: boolean; total?: number }> {
  let scopeFilter: string
  if (options.personalOnly) {
    scopeFilter = `and(user_id.eq.${userId},shared_calendar_id.is.null)`
  } else if (options.sharedCalendarId) {
    scopeFilter = `shared_calendar_id.eq.${options.sharedCalendarId}`
  } else {
    const shared = await listAccessibleSharedCalendars(db, userId)
    const sharedIds = shared.map((calendar) => calendar.id)
    scopeFilter = sharedIds.length > 0
      ? `and(user_id.eq.${userId},shared_calendar_id.is.null),shared_calendar_id.in.(${sharedIds.join(',')})`
      : `and(user_id.eq.${userId},shared_calendar_id.is.null)`
  }

  // The exact count is computed server-side, independent of the API's row
  // cap (1000 by default, possibly lower), so truncation is detected even when
  // the transport silently returns fewer rows than `limit` asked for.
  const { data, count, error } = await db
    .from('user_events')
    .select(AGENT_EVENT_COLUMNS, { count: 'exact' })
    .or(scopeFilter)
    .neq('status', 'canceled')
    .lt('start_time', options.end)
    .gt('end_time', options.start)
    .order('start_time', { ascending: true })
    .limit(MAX_AGENT_EVENT_LIST)
  if (error) throw new Error(error.message)

  const rows = ((data ?? []) as unknown[]).slice(0, MAX_AGENT_EVENT_LIST)
  // Without a count, a full page is the only signal; report it as truncated
  // rather than risk silently hiding events.
  const truncated = typeof count === 'number'
    ? count > rows.length
    : rows.length >= MAX_AGENT_EVENT_LIST
  return {
    events: rows.map(toAgentEventView),
    truncated,
    ...(typeof count === 'number' ? { total: count } : {}),
  }
}
