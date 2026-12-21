import type { PrepCard, PrepEvent } from '../../../lib/companion/prepCards'

export type PrepState =
  | { status: 'loading' }
  | { status: 'cards'; cards: PrepCard[] }
  | { status: 'no_notes' }
  | { status: 'upgrade' }
  | { status: 'error'; message: string }

type Cached = { hash: string; cards: PrepCard[]; day: string }

/** CMP-010: the prep request for an agenda event. Pure, so it is tested without fetch. */
export function prepUrl(event: PrepEvent, have: string | null): string {
  const query = new URLSearchParams({ event_id: event.id, title: event.title, start: new Date(Date.parse(event.start_time)).toISOString() })
  if (event.course_context_code) query.set('course', event.course_context_code)
  if (event.attendees?.length) query.set('attendees', event.attendees.slice(0, 10).join(','))
  if (event.tags?.length) query.set('tags', event.tags.slice(0, 10).join(',').slice(0, 600))
  if (event.conference_link) query.set('conference', '1')
  if (have) query.set('have', have)
  return '/api/companion/prep?' + query
}

/** Turns the route's answer (plus any cached cards) into what the agenda shows. */
export function prepStateFrom(status: number, body: unknown, cached: Cached | null): { state: PrepState; store: Cached | null } {
  const data = (body ?? {}) as { status?: string; hash?: string | null; cards?: PrepCard[]; code?: string }
  if (status === 403) return { state: { status: 'upgrade' }, store: null }
  if (status === 429) return { state: { status: 'error', message: "You've used this week's AI questions." }, store: null }
  if (status < 200 || status >= 300) return { state: { status: 'error', message: 'Could not prepare cards right now.' }, store: null }
  if (data.status === 'unchanged' && cached?.cards.length) return { state: { status: 'cards', cards: cached.cards }, store: cached }
  if (data.status === 'cards' && Array.isArray(data.cards) && data.cards.length && typeof data.hash === 'string') {
    return { state: { status: 'cards', cards: data.cards }, store: { hash: data.hash, cards: data.cards, day: '' } }
  }
  return { state: { status: 'no_notes' }, store: null }
}

const cacheKey = (userId: string, eventId: string) => `companion.prep.${userId}.${eventId}`

/** Fetches cards once per event per day; later calls send the hash so unchanged notes cost nothing. */
export async function loadPrep(userId: string, event: PrepEvent, signal?: AbortSignal): Promise<PrepState> {
  const day = new Date().toDateString()
  let cached: Cached | null = null
  try {
    const value = JSON.parse(localStorage.getItem(cacheKey(userId, event.id)) || 'null')
    if (value?.day === day && typeof value.hash === 'string' && Array.isArray(value.cards)) cached = value
  } catch {}
  try {
    const res = await fetch(prepUrl(event, cached?.hash ?? null), { signal, cache: 'no-store' })
    const { state, store } = prepStateFrom(res.status, await res.json().catch(() => null), cached)
    try {
      if (store) localStorage.setItem(cacheKey(userId, event.id), JSON.stringify({ ...store, day }))
    } catch {}
    return state
  } catch {
    return cached?.cards.length ? { status: 'cards', cards: cached.cards } : { status: 'error', message: 'Could not prepare cards right now.' }
  }
}

/** CMP-010: a prep nudge whose request failed is tried again; no notes or no plan is final. */
export function prepNudgeRetry(state: PrepState): boolean {
  return state.status === 'error' || state.status === 'loading'
}

/** The nudged list without one event occurrence, so the next check can retry it. */
export function releasePrepNudge(nudged: unknown, key: string): string[] {
  return Array.isArray(nudged) ? nudged.filter((item): item is string => typeof item === 'string' && item !== key) : []
}
