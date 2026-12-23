import type { LessonPreview } from './types'

export type Track = Pick<LessonPreview, 'slug' | 'title' | 'image'> & { seconds: number }
/** Distance from the left and bottom edges of the window, so the player opens upward. */
export type Spot = { left: number; bottom: number }
type Size = { width: number; height: number }

export const EDGE = 8

export function formatTime(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** Keeps the whole player on screen. The left and bottom edges win when it is larger than the window. */
export function keepOnScreen(spot: Spot, player: Size, view: Size): Spot {
  const fit = (value: number, room: number) => Math.max(EDGE, Math.min(value, room - EDGE))
  return { left: fit(spot.left, view.width - player.width), bottom: fit(spot.bottom, view.height - player.height) }
}

/** Saved values come from the browser, so anything unexpected is ignored. */
export function readSpot(saved: string | null): Spot | null {
  try {
    const { left, bottom } = JSON.parse(saved ?? 'null') ?? {}
    return Number.isFinite(left) && Number.isFinite(bottom) ? { left, bottom } : null
  } catch {
    return null
  }
}

/** The lesson on screen, or the first one on the Learn page. */
export function trackForPath(tracks: readonly Track[], pathname: string | null): number {
  return Math.max(0, tracks.findIndex(({ slug }) => pathname === `/learn/${slug}`))
}

/** The clip to play when one ends, or null after the last. */
export function clipAfter(current: number, count: number): number | null {
  return current + 1 < count ? current + 1 : null
}

/** Only one recording plays at a time, including the one inside each lesson. */
export function pauseOthers<T extends { pause(): void }>(playing: unknown, recordings: Iterable<T>): void {
  for (const recording of recordings) if (recording !== playing) recording.pause()
}
