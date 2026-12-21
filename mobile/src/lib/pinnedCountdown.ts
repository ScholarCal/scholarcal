import { eventEmoji, withEventEmoji } from '../../../lib/calendar/eventEmoji'

/**
 * NTF-014: the Lock Screen countdown is a snapshot of the event taken when
 * it was pinned. When the calendar shows that event with a new time or title
 * (or cancelled), the snapshot has to follow, or the Live Activity keeps
 * counting down to the old start.
 */

/** IOS-015: `ends` and `place` feed the expanded Dynamic Island; both are optional. */
export type PinnedCountdown = { id: string; title: string; starts: number; assignment: boolean; ends?: number; place?: string }

type PinnableEvent = {
  id: string
  provider?: string | null
  title: string
  description?: string | null
  start_time: string
  end_time?: string | null
  location?: string | null
  status?: string | null
  all_day?: boolean | null
  source_type_label?: string | null
}

export const PINNED_COUNTDOWN_KEY = 'scholarcal.countdown.pinned'

export function pinnedCountdownId(event: Pick<PinnableEvent, 'id' | 'provider'>): string {
  return (event.provider ?? 'local') + ':' + event.id
}

export function countdownFor(event: PinnableEvent): PinnedCountdown {
  return {
    id: pinnedCountdownId(event),
    // IOS-021: the same theme emoji as the reminder push (NTF-015), never doubled.
    title: withEventEmoji(event.title, eventEmoji({ title: event.title, description: event.description, type: event.source_type_label })),
    starts: Date.parse(event.start_time),
    assignment: event.source_type_label === 'assignment',
    ...islandDetail(event),
  }
}

/** IOS-015: the end time (when after the start) and a short place, omitted when unknown. */
function islandDetail(event: PinnableEvent): Pick<PinnedCountdown, 'ends' | 'place'> {
  const starts = Date.parse(event.start_time)
  const ends = event.end_time ? Date.parse(event.end_time) : NaN
  const place = (event.location ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  return { ...(Number.isFinite(ends) && ends > starts ? { ends } : {}), ...(place ? { place } : {}) }
}

export type PinnedReconciliation =
  | { action: 'update'; pin: PinnedCountdown }
  | { action: 'end' }
  | { action: 'forget' }
  | null

/**
 * What to do with the pinned activity given freshly loaded events. `null`
 * means nothing changed, or the pinned event isn't in the loaded range (it is
 * left alone rather than guessed at).
 */
export function reconcilePinnedCountdown(pinned: PinnedCountdown | null, events: PinnableEvent[], now: number): PinnedReconciliation {
  if (!pinned) return null
  if (pinned.starts <= now) return { action: 'forget' }
  const event = events.find((candidate) => pinnedCountdownId(candidate) === pinned.id)
  if (!event) return null
  const next = countdownFor(event)
  if (['cancelled', 'canceled'].includes(event.status ?? '') || event.all_day || !Number.isFinite(next.starts) || next.starts <= now) {
    return { action: 'end' }
  }
  if (next.starts === pinned.starts && next.title === pinned.title && next.assignment === pinned.assignment && next.ends === pinned.ends && next.place === pinned.place) return null
  return { action: 'update', pin: next }
}

export function readPinnedCountdown(storage: Pick<Storage, 'getItem'> | undefined): PinnedCountdown | null {
  try {
    const value = JSON.parse(storage?.getItem(PINNED_COUNTDOWN_KEY) ?? 'null')
    return value && typeof value.id === 'string' && typeof value.title === 'string' && Number.isFinite(value.starts)
      ? {
        id: value.id, title: value.title, starts: value.starts, assignment: value.assignment === true,
        ...(Number.isFinite(value.ends) ? { ends: value.ends } : {}),
        ...(typeof value.place === 'string' && value.place ? { place: value.place } : {}),
      }
      : null
  } catch {
    return null
  }
}
