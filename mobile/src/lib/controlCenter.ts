import { Capacitor, registerPlugin } from '@capacitor/core'
import { eventEmoji, withEventEmoji } from '../../../lib/calendar/eventEmoji'

/**
 * IOS-010: the next event the iOS Control Center "Next event" control and the
 * "What's next on my calendar" shortcut read. The app writes it into the App
 * Group (group.com.scholarcal.app) whenever the calendar loads; the widget
 * extension and App Intents only read it, so they never need the network or
 * the user's session.
 *
 * IOS-020: the app shares the next few events (`upcoming`), not one, so the
 * control and the shortcut move on to the following event once the first has
 * started instead of saying "Nothing scheduled" until the app is opened again.
 * IOS-021: titles carry the theme emoji (NTF-015 map), never doubled.
 */
export type SharedNextEvent = { id: string; title: string; starts: number; ends: number | null }
export type SharedUpcoming = SharedNextEvent & { upcoming: SharedNextEvent[] }

type EventLike = {
  id: string
  title?: string | null
  description?: string | null
  source_type_label?: string | null
  start_time: string
  end_time?: string | null
  all_day?: boolean | null
  status?: string | null
}

const INACTIVE = new Set(['cancelled', 'canceled', 'completed'])

/** How many upcoming events the App Group holds (IOS-020). */
export const CONTROL_UPCOMING_LIMIT = 8

/** Same title (case and punctuation aside) at the same start minute: one event imported twice. */
function duplicateKey(title: string, starts: number) {
  return title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + '|' + Math.floor(starts / 60_000)
}

/** Timed, active events starting after `now` within `horizonDays`, soonest first, duplicates once. */
export function controlUpcomingEvents(events: EventLike[], now: number, horizonDays = 7, limit = CONTROL_UPCOMING_LIMIT): SharedNextEvent[] {
  const until = now + horizonDays * 86_400_000
  const candidates: Array<{ event: EventLike; start: number }> = []
  for (const event of events) {
    if (event.all_day || INACTIVE.has(String(event.status ?? '').toLowerCase())) continue
    const start = Date.parse(event.start_time)
    if (!Number.isFinite(start) || start <= now || start > until) continue
    candidates.push({ event, start })
  }
  candidates.sort((a, b) => a.start - b.start)
  const seen = new Set<string>()
  const shared: SharedNextEvent[] = []
  for (const { event, start } of candidates) {
    const title = (event.title ?? '').trim() || 'Untitled event'
    const key = duplicateKey(title, start)
    if (seen.has(key)) continue
    seen.add(key)
    const end = event.end_time ? Date.parse(event.end_time) : NaN
    shared.push({
      id: event.id,
      title: withEventEmoji(title, eventEmoji({ title, description: event.description, type: event.source_type_label })),
      starts: start,
      ends: Number.isFinite(end) ? end : null,
    })
    if (shared.length >= limit) break
  }
  return shared
}

/** Soonest timed, active event starting after `now` within `horizonDays`. */
export function controlNextEvent(events: EventLike[], now: number, horizonDays = 7): SharedNextEvent | null {
  return controlUpcomingEvents(events, now, horizonDays, 1)[0] ?? null
}

/** Same payload as last time, so the controls are not reloaded for nothing. */
export function sameSharedNextEvent(a: SharedNextEvent | SharedUpcoming | null, b: SharedNextEvent | SharedUpcoming | null) {
  return JSON.stringify(a) === JSON.stringify(b)
}

const plugin = registerPlugin<{
  shareNextEvent(input: Partial<SharedUpcoming>): Promise<void>
}>('NextEvent')

let lastShared: SharedUpcoming | null | undefined

/** Publish the upcoming events to the App Group (iOS only; a no-op elsewhere). */
export async function publishNextEvent(events: EventLike[], now = Date.now()) {
  if (Capacitor.getPlatform() !== 'ios') return
  const upcoming = controlUpcomingEvents(events, now)
  const next: SharedUpcoming | null = upcoming.length ? { ...upcoming[0], upcoming } : null
  if (lastShared !== undefined && sameSharedNextEvent(lastShared, next)) return
  lastShared = next
  // An empty object clears it, so the control shows "Nothing scheduled".
  await plugin.shareNextEvent(next ?? {}).catch(() => { lastShared = undefined })
}

/**
 * Sign-out: remove the previous account's next event from the App Group, so
 * the Control Center control and the "What's next" shortcut (which read it
 * without a session) stop showing it. Always written, never deduplicated.
 */
export async function clearSharedNextEvent() {
  lastShared = undefined
  if (Capacitor.getPlatform() !== 'ios') return
  await plugin.shareNextEvent({}).catch(() => undefined)
}
