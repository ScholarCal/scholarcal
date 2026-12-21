/**
 * Decides whether a finished touch was a sideways swipe between calendar
 * periods (IOS-013), and which way.
 *
 * Kept pure so the thresholds are testable without a touch screen. A swipe must
 * travel far enough to be deliberate and be clearly more horizontal than
 * vertical, so the month grid's vertical scroll and the agenda's scroll never
 * turn into a period change.
 */
export const SWIPE_MIN_DISTANCE_PX = 60
export const SWIPE_MAX_DURATION_MS = 700
/** Horizontal travel must be at least this many times the vertical travel. */
export const SWIPE_DOMINANCE = 1.5

export type SwipeStep = -1 | 1

export function swipeStep(gesture: { dx: number; dy: number; durationMs: number; touches?: number }): SwipeStep | null {
  const { dx, dy, durationMs } = gesture
  if ((gesture.touches ?? 1) !== 1) return null
  if (![dx, dy, durationMs].every(Number.isFinite)) return null
  if (durationMs < 0 || durationMs > SWIPE_MAX_DURATION_MS) return null
  if (Math.abs(dx) < SWIPE_MIN_DISTANCE_PX) return null
  if (Math.abs(dx) < Math.abs(dy) * SWIPE_DOMINANCE) return null
  // Finger moving left reveals what comes next, as in Apple's Calendar.
  return dx < 0 ? 1 : -1
}
