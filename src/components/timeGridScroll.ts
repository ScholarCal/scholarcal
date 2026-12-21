export function initialTimeGridScrollTop(nowMinutes: number, slotHeight: number): number {
  const targetHours = (nowMinutes - 60) / 60
  const unclamped = targetHours * slotHeight
  return Math.max(0, Math.min(23 * slotHeight, unclamped))
}

/**
 * Preserve the time displayed at the vertical center of a 24-hour grid while
 * its hour height changes. The result is clamped to the new scroll range.
 */
export function preserveTimeGridCenterScrollTop(
  scrollTop: number,
  viewportHeight: number,
  previousSlotHeight: number,
  nextSlotHeight: number,
): number {
  if (
    !Number.isFinite(scrollTop)
    || !Number.isFinite(viewportHeight)
    || !Number.isFinite(previousSlotHeight)
    || !Number.isFinite(nextSlotHeight)
    || viewportHeight < 0
    || previousSlotHeight <= 0
    || nextSlotHeight <= 0
  ) {
    return 0
  }

  const previousCenter = scrollTop + viewportHeight / 2
  const centeredHour = previousCenter / previousSlotHeight
  const nextScrollTop = centeredHour * nextSlotHeight - viewportHeight / 2
  const maxScrollTop = Math.max(0, 24 * nextSlotHeight - viewportHeight)

  return Math.max(0, Math.min(maxScrollTop, nextScrollTop))
}
