export function addMonths(date: Date, count: number): Date {
  const next = new Date(date)
  next.setDate(1) // Normalize to first of month BEFORE adding to prevent skipping 30-day months
  next.setMonth(next.getMonth() + count)
  next.setDate(1)
  return next
}

export function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function buildMonthWindow(anchorDate: Date, before = 0, after = 2): Date[] {
  // Start from the anchor month (not previous month) so the current month
  // is visible immediately without requiring a scroll-down on page load.
  // Past months are loaded dynamically via infinite scroll (prependMonths).
  const result: Date[] = []
  for (let i = -before; i <= after; i++) {
    result.push(addMonths(anchorDate, i))
  }
  return result
}

export function calculatePrependedScrollTop(
  previousScrollTop: number,
  previousScrollHeight: number,
  nextScrollHeight: number
): number {
  return previousScrollTop + Math.max(0, nextScrollHeight - previousScrollHeight)
}

/**
 * Picks the month the header should display from live intersection ratios.
 * Highest ratio wins; ties go to the chronologically earliest month (keys are
 * "YYYY-MM", so lexicographic order is chronological); null when nothing
 * meets the minimum ratio — the caller keeps the previous header value.
 */
export function selectDominantMonth(
  ratios: Array<{ key: string; ratio: number }>,
  minRatio = 0.3,
): string | null {
  let bestKey: string | null = null
  let bestRatio = 0

  for (const { key, ratio } of ratios) {
    if (ratio < minRatio) continue
    if (ratio > bestRatio || (ratio === bestRatio && bestKey !== null && key < bestKey)) {
      bestKey = key
      bestRatio = ratio
    }
  }

  return bestKey
}

/**
 * Whether a downward pull should load the months before the first one shown.
 *
 * The window starts on the current month with nothing above it, so the top
 * sentinel is already inside the observer's margin on first paint. An
 * IntersectionObserver only reports changes, so it never fires again for a
 * sentinel that never left view, and waiting for it meant past months never
 * loaded. The gesture handler asks this instead: only after the initial
 * anchor scroll, only for a real pull (not a scroll back up the list), and
 * only while the top sentinel is actually in view.
 */
export function shouldPrependOnPull(state: {
  anchorDone: boolean
  pulledDown: boolean
  topSentinelVisible: boolean
}): boolean {
  return state.anchorDone && state.pulledDown && state.topSentinelVisible
}
