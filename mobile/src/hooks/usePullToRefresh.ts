import { useCallback, useRef, useState } from 'react'
import { MAX_PULL_PX, pullDistance, shouldRefresh } from '../lib/pullToRefresh'

/**
 * Wires the pull gesture to a reload.
 *
 * The screens scroll in the web view's own scroll view rather than in a
 * `overflow: auto` element, so the position to read is the document's, not a
 * container's. Touch handlers are attached to the screen's root because the
 * gesture has to be seen wherever it starts.
 */
export function usePullToRefresh(onRefresh: () => Promise<unknown>) {
  const [distance, setDistance] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const startYRef = useRef<number | null>(null)
  // Read through a ref so a gesture in flight cannot start a second reload.
  const refreshingRef = useRef(false)

  const onTouchStart = useCallback((event: React.TouchEvent) => {
    if (refreshingRef.current) return
    startYRef.current = event.touches[0]?.clientY ?? null
  }, [])

  const onTouchMove = useCallback((event: React.TouchEvent) => {
    const startY = startYRef.current
    const currentY = event.touches[0]?.clientY
    if (startY == null || currentY == null || refreshingRef.current) return
    setDistance(pullDistance({
      startY,
      currentY,
      scrollTop: document.scrollingElement?.scrollTop ?? window.scrollY,
    }))
  }, [])

  const onTouchEnd = useCallback(() => {
    const pulled = distance
    startYRef.current = null
    if (!shouldRefresh(pulled)) {
      setDistance(0)
      return
    }
    refreshingRef.current = true
    setRefreshing(true)
    // Hold the indicator at a fixed height while the work runs, so it does not
    // snap back under the finger and look like the pull was ignored.
    setDistance(MAX_PULL_PX / 2)
    void Promise.resolve(onRefresh())
      .catch(() => undefined)
      .finally(() => {
        refreshingRef.current = false
        setRefreshing(false)
        setDistance(0)
      })
  }, [distance, onRefresh])

  return {
    distance,
    refreshing,
    handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd },
  }
}
