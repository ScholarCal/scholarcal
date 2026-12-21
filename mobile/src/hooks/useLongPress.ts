import { useRef } from 'react'
import { hasMovedTooFarForLongPress, LONG_PRESS_MS } from '../lib/longPress'

/**
 * Attaches to a pressable row. A short tap still opens it as before; holding
 * it fires `onLongPress` instead, and the click the browser sends right after
 * the finger lifts is swallowed so the row does not also open.
 */
export function useLongPress(onLongPress: () => void, disabled = false) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const startRef = useRef<{ x: number; y: number } | null>(null)
  const firedRef = useRef(false)

  const clear = () => {
    if (timerRef.current != null) { clearTimeout(timerRef.current); timerRef.current = null }
    startRef.current = null
  }

  const onPointerDown = (event: React.PointerEvent) => {
    if (disabled) return
    firedRef.current = false
    startRef.current = { x: event.clientX, y: event.clientY }
    timerRef.current = setTimeout(() => {
      firedRef.current = true
      onLongPress()
    }, LONG_PRESS_MS)
  }

  const onPointerMove = (event: React.PointerEvent) => {
    if (!startRef.current) return
    if (hasMovedTooFarForLongPress(startRef.current, { x: event.clientX, y: event.clientY })) clear()
  }

  const onClickCapture = (event: React.MouseEvent) => {
    if (!firedRef.current) return
    event.preventDefault()
    event.stopPropagation()
    firedRef.current = false
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: clear,
    onPointerLeave: clear,
    onPointerCancel: clear,
    onClickCapture,
  }
}
