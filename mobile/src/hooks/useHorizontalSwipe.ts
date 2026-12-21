import { useCallback, useRef } from 'react'
import { swipeStep, type SwipeStep } from '../lib/horizontalSwipe'

/**
 * Touch handlers that report a sideways swipe as a period step (IOS-013).
 *
 * Handlers are passive: nothing here calls preventDefault, so vertical
 * scrolling and the month grid's own pinch are untouched. A second finger at
 * any point cancels the gesture.
 */
export function useHorizontalSwipe(onStep: (step: SwipeStep) => void) {
  const startRef = useRef<{ x: number; y: number; at: number; multi: boolean } | null>(null)

  const onTouchStart = useCallback((event: React.TouchEvent) => {
    const touch = event.touches[0]
    if (!touch) return
    if (event.touches.length > 1) {
      if (startRef.current) startRef.current.multi = true
      return
    }
    startRef.current = { x: touch.clientX, y: touch.clientY, at: Date.now(), multi: false }
  }, [])

  const onTouchMove = useCallback((event: React.TouchEvent) => {
    if (event.touches.length > 1 && startRef.current) startRef.current.multi = true
  }, [])

  const onTouchEnd = useCallback((event: React.TouchEvent) => {
    const start = startRef.current
    startRef.current = null
    const touch = event.changedTouches[0]
    if (!start || !touch) return
    const step = swipeStep({
      dx: touch.clientX - start.x,
      dy: touch.clientY - start.y,
      durationMs: Date.now() - start.at,
      touches: start.multi ? 2 : 1,
    })
    if (step) onStep(step)
  }, [onStep])

  const onTouchCancel = useCallback(() => { startRef.current = null }, [])

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }
}
