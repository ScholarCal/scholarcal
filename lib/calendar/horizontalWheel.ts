export type WheelDelta = {
  deltaY: number
  deltaMode: number
}

/** Convert WheelEvent units to pixels before applying them to a horizontal strip. */
export function wheelDeltaPixels(
  wheel: WheelDelta,
  pageWidth: number,
  lineHeight = 40,
): number {
  if (wheel.deltaMode === 1) return wheel.deltaY * lineHeight
  if (wheel.deltaMode === 2) return wheel.deltaY * Math.max(1, pageWidth)
  return wheel.deltaY
}

/**
 * One detent from a conventional wheel should advance one calendar period.
 * Chromium reports those detents either as line units or as a roughly 100px
 * pixel delta. Small pixel deltas are trackpad motion and remain continuous.
 */
export function horizontalWheelAmount(wheel: WheelDelta, pageWidth: number): number {
  const pixels = wheelDeltaPixels(wheel, pageWidth)
  if (pixels === 0) return 0
  if (wheel.deltaMode !== 0 || Math.abs(wheel.deltaY) >= 50) {
    return Math.sign(pixels) * Math.max(1, pageWidth)
  }
  return pixels
}

/** Whether a nested vertical scroller can still consume this wheel gesture. */
export function canScrollVertically(
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  deltaY: number,
): boolean {
  if (deltaY < 0) return scrollTop > 1
  if (deltaY > 0) return scrollTop + clientHeight < scrollHeight - 1
  return false
}
