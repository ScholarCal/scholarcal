/**
 * NTF-017: the automatic iOS Live Activity countdown banner. When an event
 * reminder fires, reminders-dispatch STARTS a `NextEventAttributes` Live
 * Activity with an ActivityKit push-to-start push (iOS 17.2+), and ENDS it at
 * the event's start with the per-activity update token (or lets its stale
 * date retire it when the app never reported that token).
 *
 * Pure builders only (no Deno/Node APIs) so vitest covers them and the edge
 * function imports the same code.
 */

/** Seconds between the Unix epoch and Foundation's reference date (2001-01-01). */
export const APPLE_REFERENCE_EPOCH_S = 978_307_200

/**
 * ActivityKit decodes `content-state` with the default JSONDecoder, so a Swift
 * `Date` is a number of seconds since 2001-01-01 (not Unix seconds). APNs
 * header fields (`timestamp`, `stale-date`, `dismissal-date`) are Unix seconds.
 */
export function appleDate(ms: number): number {
  return Math.round(ms / 1000 - APPLE_REFERENCE_EPOCH_S)
}

const unix = (ms: number) => Math.floor(ms / 1000)

export type LiveActivityEvent = {
  eventId: string
  title: string
  /** Event start, epoch ms. */
  starts: number
  assignment?: boolean
}

/** Mirrors NextEventAttributes.ContentState in ios/App/NextEvent/NextEventAttributes.swift. */
export function liveActivityContentState(event: LiveActivityEvent, now: number) {
  return {
    title: event.title.slice(0, 120),
    starts: appleDate(event.starts),
    // The progress bar counts down from the moment the reminder fired.
    pinnedAt: appleDate(Math.min(now, event.starts)),
    ...(event.assignment ? { assignment: true } : {}),
  }
}

/** The push-to-start payload: starts the banner on the Lock Screen / Dynamic Island. */
export function liveActivityStartPayload(event: LiveActivityEvent, alert: { title: string; body: string }, now: number) {
  return {
    aps: {
      timestamp: unix(now),
      event: 'start',
      'content-state': liveActivityContentState(event, now),
      'attributes-type': 'NextEventAttributes',
      attributes: { eventID: event.eventId },
      alert: { title: alert.title, body: alert.body },
      // Without an end push (no update token yet) the banner goes stale at the start.
      'stale-date': unix(event.starts),
    },
  }
}

/** Moves or renames a running banner. */
export function liveActivityUpdatePayload(event: LiveActivityEvent, now: number) {
  return {
    aps: {
      timestamp: unix(now),
      event: 'update',
      'content-state': liveActivityContentState(event, now),
      'stale-date': unix(event.starts),
    },
  }
}

/** Ends the banner at the event's start; it lingers a minute, then dismisses. */
export function liveActivityEndPayload(event: LiveActivityEvent, now: number, lingerMs = 60_000) {
  return {
    aps: {
      timestamp: unix(now),
      event: 'end',
      'content-state': liveActivityContentState(event, now),
      'dismissal-date': unix(Math.max(now, event.starts) + lingerMs),
    },
  }
}

/** APNs headers for a Live Activity push. */
export function liveActivityHeaders(bundleId: string, expiresAt?: number) {
  return {
    'apns-push-type': 'liveactivity',
    'apns-topic': bundleId + '.push-type.liveactivity',
    'apns-priority': '10',
    ...(expiresAt ? { 'apns-expiration': String(unix(expiresAt)) } : {}),
    'content-type': 'application/json',
  }
}

/** Event key shared with the companion (lib/companion/calendars.ts re-exports these). */
export function externalCalendarKey(provider: string | null | undefined, calendarId: string): string {
  return 'external:' + (provider || 'calendar').toLowerCase() + ':' + calendarId
}

export function companionCalendarKey(event: { external_calendar_id?: string | null; provider?: string | null; shared_calendar_id?: string | null }): string {
  if (event.external_calendar_id) return externalCalendarKey(event.provider, event.external_calendar_id)
  if (event.shared_calendar_id) return 'shared:' + event.shared_calendar_id
  return 'scholarcal'
}

/** Shown unless its calendar was unticked. */
export function calendarSelected(key: string, hidden: readonly string[] | null | undefined): boolean {
  return !hidden?.includes(key)
}

/** Duplicate imports (same title, same start minute) share one banner. */
export function liveActivityDedupeKey(title: string, starts: number): string {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + '|' + Math.floor(starts / 60_000)
}

/** iOS ends a Live Activity after 8 h, so longer offsets (e.g. a day before) get no banner. */
export const LIVE_ACTIVITY_MAX_OFFSET_MINUTES = 240

/**
 * Whether a reminder job starts a banner: a timed event reminder at a relative
 * offset of at most 4 h (not all-day, not an absolute local-time reminder)
 * that is still upcoming, for a user who has not turned the banner off.
 */
export function liveActivityEventFrom(payload: Record<string, unknown> | null | undefined, now: number, enabled: boolean | null | undefined): LiveActivityEvent | null {
  if (enabled === false || !payload || payload.kind !== 'event_reminder') return null
  if (payload.all_day === true || payload.all_day === 'true') return null
  if (payload.local_time != null) return null
  const offset = Number(payload.offset_minutes)
  if (!Number.isFinite(offset) || offset <= 0 || offset > LIVE_ACTIVITY_MAX_OFFSET_MINUTES) return null
  const eventId = typeof payload.event_id === 'string' ? payload.event_id : null
  const title = typeof payload.title === 'string' ? payload.title.trim() : ''
  const starts = typeof payload.start_time === 'string' ? Date.parse(payload.start_time) : NaN
  if (!eventId || !title || !Number.isFinite(starts) || starts <= now) return null
  return { eventId, title, starts }
}
