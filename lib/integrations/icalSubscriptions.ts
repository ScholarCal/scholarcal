import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
import { createHash } from 'crypto'
import { OVERDUE_GRACE_DAYS, STUDY_TRIGGER_KEYWORDS } from '@/lib/planning/studyTriggers'
import { findDuplicateActiveTask } from '@/lib/tasks/dedup'
import { validateMcpServerUrl } from '@/lib/mcp/urlSafety'
import { cancelTasksForSource, ACTIVE_TASK_STATUSES } from '@/lib/tasks/lifecycle'
import { resyncSharedReminderTwins } from '@/lib/notifications/reminderQueue'
import {
  applyDefaultRemindersToSyncedEvent,
  loadReminderDefaults,
} from '@/lib/notifications/defaultReminders'

type ParsedEvent = {
  uid: string
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  /** True when the feed had no DTEND (or DTEND === DTSTART) — Canvas marks
   *  assignment due dates as zero-duration events. */
  zero_duration: boolean
  /** True when DTSTART was a date-only value (VALUE=DATE / no time component),
   *  i.e. an all-day event. Anchored at noon UTC so the calendar day is stable
   *  across timezones. */
  all_day: boolean
}

/** Values the `provider_hint` column on `calendar_subscriptions` may hold. */
export type FeedProvider = 'icloud' | 'canvas' | 'timetree' | 'ical'

/**
 * Which service published this ICS feed.
 *
 * A hint, not a contract: the sync path treats every feed the same, and the
 * value exists so the UI can name the source and so a provider-specific quirk
 * has somewhere to key off later. A pure function rather than a chain of
 * ternaries inline in the route, so adding a provider is one row and a test.
 *
 * TimeTree is here because ICS is the only integration it offers — there is no
 * public write API — so a TimeTree calendar reaches ScholarCal as a read-only
 * subscription like any other feed.
 */
export function detectFeedProvider(url: string): FeedProvider {
  const host = (() => {
    try {
      return new URL(url).hostname.toLowerCase()
    } catch {
      return url.toLowerCase()
    }
  })()

  if (host.endsWith('icloud.com')) return 'icloud'
  if (host.endsWith('instructure.com')) return 'canvas'
  if (host.endsWith('timetreeapp.com') || host.endsWith('timetree.app')) return 'timetree'
  return 'ical'
}

/**
 * Should this feed event become a plannable task (and get study blocks)?
 * Canvas assignment UIDs and zero-duration due-date markers count even when
 * the title has no study keyword ("Chapter 3 Reading", "Discussion Post").
 * Timed events with a real duration and no assignment signal are classes /
 * lectures and stay calendar-only.
 */
export function isPlannableAssignment(
  e: Pick<ParsedEvent, 'uid' | 'title' | 'zero_duration'>,
): boolean {
  return /assignment/i.test(e.uid) || STUDY_TRIGGER_KEYWORDS.test(e.title) || e.zero_duration
}

function isWithinTaskWindow(e: Pick<ParsedEvent, 'start_time'>, now: Date): boolean {
  const start = new Date(e.start_time).getTime()
  return !Number.isNaN(start) && start >= now.getTime() - OVERDUE_GRACE_DAYS * 24 * 60 * 60 * 1000
}

/**
 * The same assignment can also arrive via the Canvas API sync under a
 * different source_type/source_ref — check for an active task with the same
 * normalized title due the same UTC day before creating another one.
 */
async function hasDuplicateActiveTask(
  supabase: SupabaseClient<Database>,
  userId: string,
  title: string,
  dueAtIso: string,
): Promise<boolean> {
  const due = new Date(dueAtIso)
  if (Number.isNaN(due.getTime())) return false
  const dayStart = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate()))
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000)

  const { data } = await (supabase as any)
    .from('tasks')
    .select('id, title, due_at, status')
    .eq('user_id', userId)
    .in('status', [...ACTIVE_TASK_STATUSES])
    .gte('due_at', dayStart.toISOString())
    .lt('due_at', dayEnd.toISOString())

  return findDuplicateActiveTask(data ?? [], { title, dueAt: dueAtIso }) !== null
}

/** Strip emoji prefixes and normalize whitespace for dedup matching */
function normalizeTitle(title: string): string {
  return title
    .replace(/[\u{1F4AF}\u{270F}\u{FE0F}\u{1F4DA}\u{1F4D6}\u{2705}\u{1F525}\u{2B50}]/gu, '')
    .replace(/^\*\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function unescapeICalText(text: string): string {
  return text
    .replace(/\\n/g, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
}

/**
 * Parse an iCal date/date-time value.
 *
 * `dateOnly` is true for VALUE=DATE markers (8-digit `YYYYMMDD`, no time),
 * which are all-day events. These are anchored at NOON UTC — not midnight — so
 * the calendar day is stable across timezones. Midnight UTC renders as the
 * previous day anywhere west of UTC (e.g. an assignment due Wednesday would
 * show Tuesday 8 PM in US Eastern), which is the "a day early" bug.
 */
export function parseICalDate(value: string, tzid?: string | null): { iso: string; dateOnly: boolean } {
  const clean = value.replace(/[^0-9TZ]/g, '')
  if (clean.length >= 15) {
    const y = clean.slice(0, 4)
    const m = clean.slice(4, 6)
    const d = clean.slice(6, 8)
    const h = clean.slice(9, 11)
    const mi = clean.slice(11, 13)
    const s = clean.slice(13, 15)
    if (!clean.endsWith('Z') && tzid) {
      // Local wall time in a named zone (Apple: DTSTART;TZID=America/New_York:…).
      // Reading it as UTC put a 2 PM event at 9 AM Eastern (ICS-002).
      const zoned = zonedWallTimeToUtc(+y, +m, +d, +h, +mi, +s, tzid)
      if (zoned) return { iso: zoned.toISOString(), dateOnly: false }
    }
    return { iso: `${y}-${m}-${d}T${h}:${mi}:${s}.000Z`, dateOnly: false }
  }
  if (clean.length >= 8) {
    const y = clean.slice(0, 4)
    const m = clean.slice(4, 6)
    const d = clean.slice(6, 8)
    return { iso: `${y}-${m}-${d}T12:00:00.000Z`, dateOnly: true }
  }
  return { iso: new Date(value).toISOString(), dateOnly: false }
}

/** Offset (ms) of `timeZone` from UTC at instant `utcMs`, or null for an unknown zone. */
function zoneOffsetMs(utcMs: number, timeZone: string): number | null {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(utcMs))
  } catch {
    return null
  }
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'))
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

/**
 * Convert a wall-clock time in an IANA zone to a UTC instant. Unknown zone
 * names (e.g. Windows names a VTIMEZONE defines inline) return null so the
 * caller keeps the old UTC reading rather than dropping the event.
 */
export function zonedWallTimeToUtc(
  y: number, mo: number, d: number, h: number, mi: number, s: number, timeZone: string,
): Date | null {
  const tz = timeZone.replace(/^"|"$/g, '').trim()
  if (!tz) return null
  const wall = Date.UTC(y, mo - 1, d, h, mi, s)
  const first = zoneOffsetMs(wall, tz)
  if (first == null) return null
  let utc = wall - first
  // A second pass settles times near a DST change.
  const second = zoneOffsetMs(utc, tz)
  if (second != null && second !== first) utc = wall - second
  return new Date(utc)
}

function tzidParam(rawProp: string): string | null {
  const match = /;TZID=("[^"]*"|[^;:]*)/i.exec(rawProp)
  return match ? match[1].replace(/^"|"$/g, '') : null
}

export function parseIcsText(ics: string): ParsedEvent[] {
  const events: ParsedEvent[] = []
  const unfolded = ics.replace(/\r?\n[ \t]/g, '')
  const lines = unfolded.split(/\r?\n/)

  let inEvent = false
  let current: Partial<ParsedEvent> = {}
  // Calendar-wide default zone for floating times (Apple, Google set this).
  const calendarTz = /^X-WR-TIMEZONE:(.+)$/m.exec(unfolded)?.[1]?.trim() || null

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true
      current = {}
      continue
    }
    if (line === 'END:VEVENT') {
      inEvent = false
      if (current.title && current.start_time) {
        // Canvas assignments often lack DTEND — default to start + 1 hour
        const zeroDuration = current.end_time == null || current.end_time === current.start_time
        const endTime = current.end_time && current.end_time !== current.start_time
          ? current.end_time
          : new Date(new Date(current.start_time).getTime() + 3600000).toISOString()
        const uid = current.uid || `${current.title}|${current.start_time}`
        events.push({
          uid,
          title: current.title,
          description: current.description ?? null,
          location: current.location ?? null,
          start_time: current.start_time,
          end_time: endTime,
          zero_duration: zeroDuration,
          all_day: current.all_day ?? false,
        })
      }
      continue
    }
    if (!inEvent) continue

    const idx = line.indexOf(':')
    if (idx === -1) continue
    const rawProp = line.slice(0, idx)
    const prop = rawProp.split(';')[0].toUpperCase()
    const value = line.slice(idx + 1)

    switch (prop) {
      case 'UID':
        current.uid = unescapeICalText(value)
        break
      case 'SUMMARY':
        current.title = unescapeICalText(value)
        break
      case 'DESCRIPTION':
        current.description = unescapeICalText(value)
        break
      case 'LOCATION':
        current.location = unescapeICalText(value)
        break
      case 'DTSTART': {
        const parsed = parseICalDate(value, tzidParam(rawProp) ?? calendarTz)
        current.start_time = parsed.iso
        // All-day when the value is date-only or the property carries VALUE=DATE.
        current.all_day = parsed.dateOnly || /VALUE=DATE/i.test(rawProp)
        break
      }
      case 'DTEND':
        current.end_time = parseICalDate(value, tzidParam(rawProp) ?? calendarTz).iso
        break
    }
  }

  return events
}

function eventHash(e: ParsedEvent): string {
  const payload = JSON.stringify({
    title: e.title,
    description: e.description,
    location: e.location,
    start_time: e.start_time,
    end_time: e.end_time,
  })
  return createHash('md5').update(payload).digest('hex')
}

/**
 * Give each feed UID a stable user_events primary key. Concurrent syncs then
 * upsert the same row instead of creating two rows before the unique
 * subscription link is claimed.
 */
export function deterministicSubscriptionEventId(
  userId: string,
  subscriptionId: string,
  eventUid: string,
): string {
  const hex = createHash('sha256')
    .update(JSON.stringify([userId, subscriptionId, eventUid]))
    .digest('hex')
    .slice(0, 32)
  const variant = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/** A feed larger than this is not a calendar; refusing beats parsing it. */
const MAX_ICS_BYTES = 8 * 1024 * 1024
/** A hung feed must not hold a scheduled run open. */
const ICS_FETCH_TIMEOUT_MS = 20_000

export type IcsFetchResult =
  | { changed: true; text: string; etag: string | null; lastModified: string | null }
  /** The server answered 304: nothing to parse, nothing to write. */
  | { changed: false }

/**
 * `webcal://` is the scheme Apple Calendar (and Canvas, Outlook) hand out for
 * a subscribable feed. It is plain HTTPS underneath; without this rewrite the
 * SSRF guard rejects the link before it is ever fetched (ICS-001).
 */
export function normalizeFeedUrl(url: string): string {
  return url.trim().replace(/^webcal:\/\//i, 'https://')
}

/**
 * Fetch a calendar feed, safely enough to do it unattended.
 *
 * Everything here beyond the original bare `fetch` exists because this now runs
 * on a schedule against a URL the user supplied:
 *
 * - **Conditional request.** A Canvas calendar changes a few times a week and is
 *   polled every half hour. Sending the stored validators turns the other ~330
 *   weekly fetches into 304s with no body and no parse.
 * - **Timeout.** A feed that never answers would otherwise hold a slot in the
 *   batch open indefinitely.
 * - **Size cap**, read incrementally, so an enormous or endless response is cut
 *   off rather than buffered whole.
 * - **SSRF guard.** `feed_url` is validated only as a URL, so without this a
 *   user could point a server-side fetch at internal infrastructure. Reuses the
 *   check already written for MCP servers.
 */
export async function fetchIcsFeed(
  url: string,
  validators: { etag?: string | null; lastModified?: string | null } = {},
): Promise<IcsFetchResult> {
  url = normalizeFeedUrl(url)
  const safety = validateMcpServerUrl(url, { allowLocalhost: false })
  if (!safety.ok) throw new Error('ICAL_URL_NOT_ALLOWED')

  const headers: Record<string, string> = {
    'User-Agent': 'ScholarCal/1.0 (+https://scholarcal.com)',
    Accept: 'text/calendar,text/plain,*/*',
  }
  if (validators.etag) headers['If-None-Match'] = validators.etag
  if (validators.lastModified) headers['If-Modified-Since'] = validators.lastModified

  const res = await fetch(url, { headers, signal: AbortSignal.timeout(ICS_FETCH_TIMEOUT_MS) })

  if (res.status === 304) return { changed: false }
  if (!res.ok) throw new Error(`ICAL_FETCH_FAILED:${res.status}`)

  const declared = Number(res.headers.get('content-length') ?? '0')
  if (Number.isFinite(declared) && declared > MAX_ICS_BYTES) throw new Error('ICAL_FEED_TOO_LARGE')

  // Read incrementally: a server may under-report or omit content-length.
  const reader = res.body?.getReader()
  let text = ''
  if (reader) {
    const decoder = new TextDecoder()
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_ICS_BYTES) {
        await reader.cancel().catch(() => undefined)
        throw new Error('ICAL_FEED_TOO_LARGE')
      }
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
  } else {
    text = await res.text()
  }

  if (!text.includes('BEGIN:VCALENDAR')) throw new Error('ICAL_INVALID_FORMAT')
  return {
    changed: true,
    text,
    etag: res.headers.get('etag'),
    lastModified: res.headers.get('last-modified'),
  }
}

/** Unconditional fetch, for the add-feed validation path. */
export async function fetchIcsUrl(url: string): Promise<string> {
  const result = await fetchIcsFeed(url)
  if (!result.changed) throw new Error('ICAL_INVALID_FORMAT')
  return result.text
}

export type SyncSubscriptionResult = {
  imported: number
  updated: number
  stale: number
  /** True when the feed answered 304 and nothing was parsed or written. */
  unchanged?: boolean
}

export async function syncSubscription(
  supabase: SupabaseClient<Database>,
  userId: string,
  subscription: {
    id: string
    feed_url: string
    etag?: string | null
    last_modified?: string | null
    content_hash?: string | null
  },
  options: { useValidators?: boolean } = {}
): Promise<SyncSubscriptionResult> {
  // Validators are only sent on scheduled runs. A person pressing "sync now" is
  // usually doing it because they think something is missing, and answering
  // that with a 304 and no work would be the wrong response.
  const fetched = await fetchIcsFeed(
    subscription.feed_url,
    options.useValidators
      ? { etag: subscription.etag, lastModified: subscription.last_modified }
      : {},
  )

  if (!fetched.changed) {
    await (supabase as any)
      .from('calendar_subscriptions')
      .update({
        last_synced_at: new Date().toISOString(),
        last_unchanged_at: new Date().toISOString(),
        last_error: null,
        consecutive_failures: 0,
      })
      .eq('id', subscription.id)
    return { imported: 0, updated: 0, stale: 0, unchanged: true }
  }

  // Canvas returns an ETag and then ignores If-None-Match, so the conditional
  // request above cannot save anything against the largest feed here. Hashing
  // the body catches what it was meant to: identical bytes, nothing to do.
  const contentHash = createHash('sha256').update(fetched.text).digest('hex')
  if (options.useValidators && subscription.content_hash && subscription.content_hash === contentHash) {
    await (supabase as any)
      .from('calendar_subscriptions')
      .update({
        last_synced_at: new Date().toISOString(),
        last_unchanged_at: new Date().toISOString(),
        last_error: null,
        consecutive_failures: 0,
        etag: fetched.etag,
        last_modified: fetched.lastModified,
      })
      .eq('id', subscription.id)
    return { imported: 0, updated: 0, stale: 0, unchanged: true }
  }

  const events = parseIcsText(fetched.text)

  // Lazily read once per sync: a feed can import hundreds of events, the
  // preference does not change between them, and a feed with nothing new should
  // not pay for the query at all.
  let reminderDefaultsCache: Awaited<ReturnType<typeof loadReminderDefaults>> | undefined
  const reminderDefaults = async () => {
    if (reminderDefaultsCache === undefined) {
      reminderDefaultsCache = await loadReminderDefaults(supabase, userId)
    }
    return reminderDefaultsCache
  }

  const { data: existingLinks } = await (supabase as any)
    .from('calendar_subscription_events')
    .select('id, event_uid, event_hash, user_event_id, is_stale')
    .eq('subscription_id', subscription.id)

  const existingByUid = new Map<string, any>()
  for (const row of existingLinks ?? []) existingByUid.set(row.event_uid, row)

  let imported = 0
  let updated = 0
  // Pre-load existing user_events from other sources (e.g. Canvas API) for dedup
  // Match by normalized title + same calendar day to avoid creating duplicates
  const existingTitleDayKeys = new Set<string>()
  if (events.length > 0) {
    const { data: otherEvents } = await supabase
      .from('user_events')
      .select('title, start_time')
      .eq('user_id', userId)
      .in('source', ['canvas'] as any[])
      .neq('status', 'canceled' as any)

    for (const oe of otherEvents ?? []) {
      if (oe.title && oe.start_time) {
        const day = oe.start_time.slice(0, 10)
        existingTitleDayKeys.add(`${normalizeTitle(oe.title)}|${day}`)
      }
    }
  }

  const seenUids = new Set<string>()

  for (const e of events) {
    seenUids.add(e.uid)
    const hash = eventHash(e)
    const existing = existingByUid.get(e.uid)

    if (!existing) {
      // Skip if this event already exists via Canvas API (same title + same day)
      const day = e.start_time.slice(0, 10)
      const titleKey = `${normalizeTitle(e.title)}|${day}`
      if (existingTitleDayKeys.has(titleKey)) {
        continue
      }

      const userEventId = deterministicSubscriptionEventId(userId, subscription.id, e.uid)
      const { data: newEvent, error: insertErr } = await supabase
        .from('user_events')
        .upsert({
          id: userEventId,
          user_id: userId,
          title: e.title,
          description: e.description,
          location: e.location,
          start_time: e.start_time,
          end_time: e.end_time,
          all_day: e.all_day,
          status: 'scheduled',
          source: 'ical_subscription',
        } as any, { onConflict: 'id' })
        .select('id')
        .single()
      if (insertErr || !newEvent) continue

      const { error: linkError } = await (supabase as any).from('calendar_subscription_events').upsert({
        user_id: userId,
        subscription_id: subscription.id,
        event_uid: e.uid,
        event_hash: hash,
        user_event_id: newEvent.id,
        is_stale: false,
        last_seen_at: new Date().toISOString(),
      }, { onConflict: 'subscription_id,event_uid' })
      if (linkError) continue

      // An iCal feed is how an Apple (or any) calendar reaches ScholarCal, and
      // reminding on those events is the whole point of pointing a feed here.
      // Best-effort: a reminder must never fail the subscription sync.
      await applyDefaultRemindersToSyncedEvent({
        db: supabase,
        settings: await reminderDefaults(),
        event: {
          // Same value the upsert above used as the primary key; referencing it
          // directly avoids reading it back off an untyped row.
          id: userEventId,
          user_id: userId,
          title: e.title,
          start_time: e.start_time,
          end_time: e.end_time,
          all_day: e.all_day,
          status: 'scheduled',
          source: 'ical_subscription',
          reminder_schedule: null,
        },
      })
      imported += 1

      // Auto-create a plannable task for assignments (recent/upcoming only,
      // so a feed full of past-semester items doesn't flood the task list)
      if (
        isPlannableAssignment(e) &&
        isWithinTaskWindow(e, new Date()) &&
        !(await hasDuplicateActiveTask(supabase, userId, e.title, e.start_time))
      ) {
        await supabase.from('tasks').upsert({
          user_id: userId,
          title: e.title,
          due_at: e.start_time,
          priority: /(exam|midterm|final|test)\b/i.test(e.title) ? 'high' : 'medium',
          status: 'ready',
          source: 'ical',
          source_type: 'calendar_event',
          source_ref: newEvent.id,
        } as any, { onConflict: 'user_id,source_type,source_ref', ignoreDuplicates: true })
      }
      continue
    }

    if (existing.event_hash !== hash) {
      // REM-013: the old title/start, so a shared twin left behind gets its reminders back.
      let before: { title?: string | null; start_time?: string | null; shared_calendar_id?: string | null } | null = null
      try {
        const lookup = await (supabase as any)
          .from('user_events')
          .select('title,start_time,shared_calendar_id')
          .eq('id', existing.user_event_id)
          .maybeSingle()
        before = lookup?.data ?? null
      } catch {
        // Best-effort: restoring a shared twin must never fail the feed sync.
        before = null
      }
      await supabase
        .from('user_events')
        .update({
          title: e.title,
          description: e.description,
          location: e.location,
          start_time: e.start_time,
          end_time: e.end_time,
          all_day: e.all_day,
          status: 'scheduled',
          source: 'ical_subscription',
        } as any)
        .eq('id', existing.user_event_id as string)

      // Keep the linked task in sync when a due date or title moves
      if (isPlannableAssignment(e)) {
        await supabase
          .from('tasks')
          .update({ title: e.title, due_at: e.start_time } as any)
          .eq('user_id', userId)
          .eq('source_type', 'calendar_event')
          .eq('source_ref', existing.user_event_id as string)
      }

      if (before && before.shared_calendar_id == null) {
        await resyncSharedReminderTwins({
          db: supabase,
          userId,
          keys: [
            { title: before.title, start_time: before.start_time },
            { title: e.title, start_time: e.start_time },
          ],
          excludeIds: [existing.user_event_id as string],
        })
      }

      updated += 1
    }

    // A link marked stale on an earlier run means the event had vanished from
    // the feed and its user_event was canceled. Seeing it again has to undo
    // that: clearing `is_stale` alone left the event canceled forever, because
    // an unchanged hash skips the update branch above.
    if (existing.is_stale) {
      await (supabase as any)
        .from('user_events')
        .update({ status: 'scheduled' })
        .eq('id', existing.user_event_id)
        .eq('source', 'ical_subscription')
    }

    await (supabase as any)
      .from('calendar_subscription_events')
      .update({
        event_hash: hash,
        is_stale: false,
        last_seen_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
  }

  // Only links that have *just* gone missing. Without the is_stale check this
  // rewrites every link and event the feed dropped long ago — 161 rows on this
  // account — on every single scheduled run.
  const staleRows = (existingLinks ?? []).filter((row: any) => !seenUids.has(row.event_uid) && !row.is_stale)
  for (const row of staleRows) {
    await (supabase as any)
      .from('calendar_subscription_events')
      .update({ is_stale: true, last_seen_at: new Date().toISOString() })
      .eq('id', row.id)
    const { data: canceledRows } = await (supabase as any)
      .from('user_events')
      .update({ status: 'canceled' })
      .eq('id', row.user_event_id)
      .eq('source', 'ical_subscription')
      .select('id,title,start_time,shared_calendar_id')
    // REM-013: a vanished personal feed event hands reminders back to its shared twin.
    const personalKeys = (Array.isArray(canceledRows) ? canceledRows : [])
      .filter((event: any) => event.shared_calendar_id == null && event.title && event.start_time)
      .map((event: any) => ({ title: event.title, start_time: event.start_time }))
    if (personalKeys.length) {
      await resyncSharedReminderTwins({ db: supabase, userId, keys: personalKeys, excludeIds: [row.user_event_id] })
    }
  }

  // Assignments that left the feed take their tasks with them (best-effort —
  // a cancellation failure must not fail the sync)
  if (staleRows.length > 0) {
    const staleEventIds = staleRows
      .map((row: any) => row.user_event_id)
      .filter((id: unknown): id is string => typeof id === 'string')
    try {
      await cancelTasksForSource({
        db: supabase as any,
        userId,
        sourceType: 'calendar_event',
        sourceRefs: staleEventIds,
      })
    } catch (error) {
      console.error('[icalSubscriptions.cancelStaleTasks.failed]', {
        subscriptionId: subscription.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // `enabled` is deliberately NOT written here. It used to be forced to true on
  // every success, which was harmless while syncing only happened when a user
  // pressed a button — but on a schedule it means a feed you switched off
  // switches itself back on within half an hour.
  await (supabase as any)
    .from('calendar_subscriptions')
    .update({
      last_synced_at: new Date().toISOString(),
      last_error: null,
      consecutive_failures: 0,
      etag: fetched.etag,
      last_modified: fetched.lastModified,
      content_hash: contentHash,
    })
    .eq('id', subscription.id)

  return { imported, updated, stale: staleRows.length }
}

export async function syncAllSubscriptions(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<{ synced: number; imported: number; updated: number; stale: number; errors: string[] }> {
  const { data: subs } = await (supabase as any)
    .from('calendar_subscriptions')
    .select('id, feed_url, enabled')
    .eq('user_id', userId)
    .eq('enabled', true)

  let synced = 0
  let imported = 0
  let updated = 0
  let stale = 0
  const errors: string[] = []

  for (const sub of subs ?? []) {
    try {
      const out = await syncSubscription(supabase, userId, sub)
      synced += 1
      imported += out.imported
      updated += out.updated
      stale += out.stale
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'ICAL_SYNC_FAILED'
      errors.push(`${sub.id.slice(0, 8)}…:${msg}`)
      await (supabase as any)
        .from('calendar_subscriptions')
        .update({ last_error: msg })
        .eq('id', sub.id)
    }
  }

  return { synced, imported, updated, stale, errors }
}

/** How long between scheduled syncs of a healthy feed. */
export const SUBSCRIPTION_SYNC_INTERVAL_MINUTES = 30
/** Never back off further than this, or a feed that recovers stays dormant. */
const MAX_BACKOFF_MINUTES = 6 * 60
/** Feeds per scheduled run. Bounds the work a single invocation can do. */
const DUE_BATCH_LIMIT = 50
/** Concurrent fetches. Matches the batch size auto-calendar-sync settled on. */
const SYNC_CONCURRENCY = 5

/**
 * Exponential backoff, in minutes, after `failures` consecutive failures.
 *
 * A feed returning 500s should not be polled as hard as one that works, but it
 * also should not be abandoned: 30m, 1h, 2h, 4h, then a 6h ceiling.
 */
export function backoffMinutes(failures: number): number {
  if (failures <= 0) return SUBSCRIPTION_SYNC_INTERVAL_MINUTES
  return Math.min(MAX_BACKOFF_MINUTES, SUBSCRIPTION_SYNC_INTERVAL_MINUTES * 2 ** failures)
}

function minutesFromNow(minutes: number): string {
  return new Date(Date.now() + minutes * 60_000).toISOString()
}

export type DueSyncSummary = {
  considered: number
  synced: number
  unchanged: number
  failed: number
  imported: number
  updated: number
  stale: number
  errors: string[]
}

/**
 * Sync every feed that is due, across all users.
 *
 * `syncAllSubscriptions` is per-user and driven by a signed-in request; this is
 * the variant a schedule needs. It requires a service-role client, because RLS
 * on `calendar_subscriptions` is `auth.uid() = user_id` and a cron has no user.
 *
 * Claiming is by `next_sync_at`, which is pushed forward before the work starts
 * rather than after it finishes — an overlapping run then finds nothing due
 * instead of syncing the same feed twice.
 */
export async function syncDueSubscriptions(
  admin: SupabaseClient<Database>,
  options: { limit?: number; dryRun?: boolean } = {},
): Promise<DueSyncSummary> {
  const summary: DueSyncSummary = {
    considered: 0, synced: 0, unchanged: 0, failed: 0,
    imported: 0, updated: 0, stale: 0, errors: [],
  }

  const { data: due, error } = await (admin as any)
    .from('calendar_subscriptions')
    .select('id, user_id, feed_url, etag, last_modified, content_hash, consecutive_failures')
    .eq('enabled', true)
    .lte('next_sync_at', new Date().toISOString())
    .order('next_sync_at', { ascending: true })
    .limit(options.limit ?? DUE_BATCH_LIMIT)

  if (error) throw new Error(`ICAL_DUE_QUERY_FAILED:${error.message}`)

  const rows = (due ?? []) as Array<{
    id: string; user_id: string; feed_url: string
    etag: string | null; last_modified: string | null; consecutive_failures: number
  }>
  summary.considered = rows.length
  if (rows.length === 0 || options.dryRun) return summary

  for (let index = 0; index < rows.length; index += SYNC_CONCURRENCY) {
    const batch = rows.slice(index, index + SYNC_CONCURRENCY)

    // Reserve the whole batch before touching any feed, so a slow sync cannot
    // be picked up again by the next minute's run.
    await (admin as any)
      .from('calendar_subscriptions')
      .update({ next_sync_at: minutesFromNow(SUBSCRIPTION_SYNC_INTERVAL_MINUTES) })
      .in('id', batch.map((row) => row.id))

    await Promise.all(batch.map(async (row) => {
      try {
        const result = await syncSubscription(admin, row.user_id, row, { useValidators: true })
        if (result.unchanged) {
          summary.unchanged += 1
        } else {
          summary.synced += 1
          summary.imported += result.imported
          summary.updated += result.updated
          summary.stale += result.stale
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'ICAL_SYNC_FAILED'
        const failures = (row.consecutive_failures ?? 0) + 1
        summary.failed += 1
        summary.errors.push(`${row.id.slice(0, 8)}…:${message}`)
        await (admin as any)
          .from('calendar_subscriptions')
          .update({
            last_error: message,
            consecutive_failures: failures,
            next_sync_at: minutesFromNow(backoffMinutes(failures)),
          })
          .eq('id', row.id)
      }
    }))
  }

  return summary
}
