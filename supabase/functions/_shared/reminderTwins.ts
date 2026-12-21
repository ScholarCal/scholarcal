/**
 * REM-013: one reminder when an event is on both your calendar and a shared
 * calendar.
 *
 * When the same user has the same event (normalized title + same start
 * instant) on their own calendar (`shared_calendar_id IS NULL`) and on a
 * shared calendar, only the personal copy reminds. Nothing is deleted or
 * hidden; the shared copy simply gets no reminder jobs.
 *
 * Dependency-free so both the Next.js workers and the Deno edge function
 * (`reminders-dispatch`) import the exact same rule.
 */

export const DUPLICATE_REMINDER_CODE = 'NOTIFICATION_DUPLICATE_SUPPRESSED'

const INACTIVE_STATUSES = new Set(['canceled', 'cancelled', 'completed'])

/** Trimmed, whitespace-collapsed, case-insensitive title key. */
export function normalizeReminderTitle(title: unknown): string {
  if (typeof title !== 'string') return ''
  return title.trim().replace(/\s+/g, ' ').toLowerCase()
}

function isActive(status: unknown) {
  return typeof status !== 'string' || !INACTIVE_STATUSES.has(status.toLowerCase())
}

function sameInstant(a: unknown, b: unknown) {
  const left = new Date(String(a)).getTime()
  const right = new Date(String(b)).getTime()
  return Number.isFinite(left) && left === right
}

export const SHARED_TWIN_COLUMNS = 'id,user_id,title,start_time,end_time,all_day,status,version,reminder_schedule,source,shared_calendar_id'

/**
 * The id of the same user's active personal copy of this event, or null.
 * Throws on a lookup error so callers can decide to fail open.
 */
export async function findPersonalTwin(
  db: any,
  { userId, title, startTime, excludeId }: { userId: string; title: unknown; startTime: string; excludeId?: string | null },
): Promise<string | null> {
  const key = normalizeReminderTitle(title)
  if (!key || !userId || !startTime) return null
  const { data, error } = await db
    .from('user_events')
    .select('id,title,start_time,status')
    .eq('user_id', userId)
    .is('shared_calendar_id', null)
    .eq('start_time', startTime)
    .limit(50)
  if (error) throw new Error(error.message)
  const twin = (data ?? []).find((row: any) => row.id !== excludeId
    && isActive(row.status)
    && sameInstant(row.start_time, startTime)
    && normalizeReminderTitle(row.title) === key)
  return twin?.id ?? null
}

/** The same user's shared-calendar copies of this event (any status). */
export async function findSharedTwins(
  db: any,
  { userId, title, startTime }: { userId: string; title: unknown; startTime: string },
): Promise<any[]> {
  const key = normalizeReminderTitle(title)
  if (!key || !userId || !startTime) return []
  const { data, error } = await db
    .from('user_events')
    .select(SHARED_TWIN_COLUMNS)
    .eq('user_id', userId)
    .not('shared_calendar_id', 'is', null)
    .eq('start_time', startTime)
    .limit(50)
  if (error) throw new Error(error.message)
  return (data ?? []).filter((row: any) => row.shared_calendar_id != null
    && sameInstant(row.start_time, startTime)
    && normalizeReminderTitle(row.title) === key)
}

/**
 * Dispatch-time safety net: when a claimed event reminder belongs to a
 * shared-calendar copy whose personal twin exists, return both ids so the
 * sender settles the job as NOTIFICATION_DUPLICATE_SUPPRESSED instead of
 * delivering it. Throws on lookup errors (callers fail open and deliver).
 */
export async function findDuplicateReminderTwin(
  db: any,
  job: { user_id: string; payload?: Record<string, unknown> | null },
): Promise<{ eventId: string; twinEventId: string } | null> {
  const payload = job.payload ?? {}
  if (payload.kind !== 'event_reminder') return null
  const eventId = typeof payload.event_id === 'string' ? payload.event_id : ''
  if (!eventId) return null
  const { data: event, error } = await db
    .from('user_events')
    .select('id,user_id,title,start_time,shared_calendar_id')
    .eq('id', eventId)
    .eq('user_id', job.user_id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!event || event.shared_calendar_id == null) return null
  const twinEventId = await findPersonalTwin(db, {
    userId: job.user_id,
    title: event.title,
    startTime: event.start_time,
    excludeId: event.id,
  })
  return twinEventId ? { eventId, twinEventId } : null
}
