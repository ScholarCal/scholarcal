export const MIN_MONTH_ZOOM = 0.7
export const MAX_MONTH_ZOOM = 2

export const MIN_WEEK_SLOT_HEIGHT = 44
export const MAX_WEEK_SLOT_HEIGHT = 104

export const MIN_DAY_SLOT_HEIGHT = 44
export const MAX_DAY_SLOT_HEIGHT = 112

const WHEEL_ZOOM_SENSITIVITY = 0.002

function clampZoom(value: number, min: number, max: number): number {
  const lower = Math.min(min, max)
  const upper = Math.max(min, max)
  if (!Number.isFinite(value)) return lower
  return Math.max(lower, Math.min(upper, value))
}

/**
 * Scale a zoom value by the change in distance between two touch points.
 * Invalid/incomplete gestures leave the starting value unchanged.
 */
export function zoomFromPinch(
  startValue: number,
  startDistance: number,
  currentDistance: number,
  min: number,
  max: number,
): number {
  const boundedStart = clampZoom(startValue, min, max)
  if (
    !Number.isFinite(startDistance)
    || !Number.isFinite(currentDistance)
    || startDistance <= 0
    || currentDistance <= 0
  ) {
    return boundedStart
  }

  return clampZoom(boundedStart * (currentDistance / startDistance), min, max)
}

/**
 * Apply modifier-wheel zoom using an exponential curve. This keeps wheel and
 * trackpad input proportional across month-scale values and pixel slot heights.
 * Positive deltaY zooms out; negative deltaY zooms in.
 */
export function zoomFromWheel(
  currentValue: number,
  deltaY: number,
  min: number,
  max: number,
): number {
  const boundedCurrent = clampZoom(currentValue, min, max)
  if (!Number.isFinite(deltaY) || deltaY === 0) return boundedCurrent

  // Bound the exponent before Math.exp so unusually large native wheel deltas
  // still clamp in the intended direction instead of overflowing to Infinity.
  const exponent = Math.max(-10, Math.min(10, -deltaY * WHEEL_ZOOM_SENSITIVITY))
  const scale = Math.exp(exponent)
  return clampZoom(boundedCurrent * scale, min, max)
}
