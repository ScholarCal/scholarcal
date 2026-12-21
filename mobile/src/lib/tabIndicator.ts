/**
 * Where the tab bar's indicator bubble should sit.
 *
 * The bar used to mark the current tab with a static background that simply
 * appeared on whichever button was active. This tracks a thumb instead: the
 * bubble follows your finger as it slides across the bar and settles where you
 * lift, which is what makes it read as one liquid object rather than four
 * separate highlights.
 *
 * Pure, so the geometry can be checked without a device — the part that is easy
 * to get subtly wrong is the edges, where a finger sits slightly outside the bar
 * and would otherwise compute a negative or out-of-range tab.
 */

export type BarGeometry = {
  /** Viewport x of the bar's left edge. */
  left: number
  /** Bar width in px. Zero or negative means it has not been laid out yet. */
  width: number
  /** How many buttons share the bar. */
  count: number
}

/**
 * The tab under a given x position, clamped to the bar.
 *
 * Returns null only when the geometry is unusable, so a caller can tell "no
 * answer" apart from "the first tab".
 */
export function tabIndexAtPosition(clientX: number, geometry: BarGeometry): number | null {
  const { left, width, count } = geometry
  if (!Number.isFinite(clientX) || width <= 0 || count <= 0) return null
  const ratio = (clientX - left) / width
  const index = Math.floor(ratio * count)
  // A thumb that strays past either end still means the nearest tab, not none.
  return Math.min(count - 1, Math.max(0, index))
}

/** How far along the bar the bubble sits, as a fraction of one tab's width. */
export function indicatorOffset(index: number, count: number): number {
  if (count <= 0) return 0
  return Math.min(count - 1, Math.max(0, index))
}

/**
 * The lens centre, in px from the bar's left edge.
 *
 * Snapping the lens to whole tabs is what made it travel "one by one". A thumb
 * moving across the bar should drag the glass continuously with it, and only
 * settle onto a tab centre when released — so this takes a raw x while dragging
 * and a tab index when at rest.
 */
export function indicatorCenterPx(
  input: { dragX: number | null; restIndex: number; lensWidth?: number },
  geometry: BarGeometry,
): number {
  const { left, width, count } = geometry
  if (width <= 0 || count <= 0) return 0
  const tabWidth = width / count
  // Clamping the centre to the bar's own edges still let half the lens hang
  // outside at either end. The lens is an object with width, so the centre has
  // to stop half a lens short of the edge.
  const half = Math.min(width / 2, Math.max(0, input.lensWidth ?? 0) / 2)
  const lowest = half
  const highest = width - half
  const settle = (value: number) => Math.min(highest, Math.max(lowest, value))

  if (input.dragX !== null && Number.isFinite(input.dragX)) {
    return settle(input.dragX - left)
  }
  return settle((indicatorOffset(input.restIndex, count) + 0.5) * tabWidth)
}
