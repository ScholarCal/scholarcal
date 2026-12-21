/**
 * Pull down to reload.
 *
 * The screens had a refresh button instead, which is not how anything else on
 * the phone works — and it spent a slot in a header that should be reserved for
 * the one action the screen is actually about. Removing the button without
 * building this would simply leave no way to reload at all.
 *
 * The arithmetic lives here because the parts that go wrong are arithmetic: a
 * gesture that starts while the list is already scrolled, one that never
 * travels far enough, and one that travels absurdly far. None of those are
 * visible in a component.
 */

/** How far the finger must effectively travel before a release reloads. */
export const PULL_THRESHOLD_PX = 68

/** Past this the indicator stops following, so a long drag is not absurd. */
export const MAX_PULL_PX = 132

/**
 * Half of the finger's travel, which is what every native list does: the
 * content lagging behind the finger is the signal that it will spring back.
 */
const RESISTANCE = 0.5

/**
 * How far to move the content for a gesture.
 *
 * Zero unless the list is already at the top — a pull that begins mid-list is
 * a scroll, and hijacking it would make the list feel stuck. Zero too for an
 * upward drag, so scrolling down from the very top still scrolls.
 */
export function pullDistance(options: {
  startY: number
  currentY: number
  scrollTop: number
}): number {
  // iOS rubber-banding drives scrollTop negative at the top of a list, which is
  // still "at the top" — testing `=== 0` would miss the entire bounce.
  if (options.scrollTop > 0) return 0
  const travelled = options.currentY - options.startY
  if (travelled <= 0) return 0
  return Math.min(travelled * RESISTANCE, MAX_PULL_PX)
}

/** Whether releasing here should reload. */
export function shouldRefresh(distance: number): boolean {
  return distance >= PULL_THRESHOLD_PX
}

/**
 * 0 to 1, for turning the spinner as it is dragged.
 *
 * Reaching 1 exactly at the threshold is the affordance: a full circle means
 * releasing will do something.
 */
export function pullProgress(distance: number): number {
  if (distance <= 0) return 0
  return Math.min(distance / PULL_THRESHOLD_PX, 1)
}
