/**
 * Long-press to select, the way every native list on the phone already works.
 *
 * The arithmetic lives here, not in the hook, because the part that goes
 * wrong is arithmetic: a press that is really the start of a scroll must not
 * fire. Distance is the tell — a scroll moves the finger, a press held still
 * does not.
 */

/** How long a press must be held before it counts as a long press. */
export const LONG_PRESS_MS = 500

/** Past this much finger travel, a held pointer is a scroll, not a press. */
export const LONG_PRESS_MOVE_TOLERANCE_PX = 10

export function hasMovedTooFarForLongPress(
  start: { x: number; y: number },
  current: { x: number; y: number },
): boolean {
  const dx = current.x - start.x
  const dy = current.y - start.y
  return Math.sqrt(dx * dx + dy * dy) > LONG_PRESS_MOVE_TOLERANCE_PX
}
