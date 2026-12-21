/**
 * Pinch-to-zoom state for the month grid.
 *
 * The web calendar zooms and the app did not, so the same month looked
 * different on the two surfaces and there was no way to trade detail for
 * overview on the smaller screen — which is where that trade matters most.
 *
 * The gesture arithmetic lives here, away from the component, because it is the
 * part that is easy to get wrong (a pinch that starts mid-gesture, a third
 * finger, a zero-distance divide) and impossible to check by eye.
 */

/**
 * The web's own range, imported rather than restated — the density curve in
 * `monthViewDensity` eases its type down toward zoom 2, so a lower ceiling here
 * would stop the app reaching the densities the curve is written for.
 */
export { MIN_MONTH_ZOOM as MIN_ZOOM, MAX_MONTH_ZOOM as MAX_ZOOM } from '../../../src/lib/calendarZoom'
import { MAX_MONTH_ZOOM, MIN_MONTH_ZOOM } from '../../../src/lib/calendarZoom'

export const DEFAULT_ZOOM = 1

export type TouchPointLike = { clientX: number; clientY: number }

export type PinchState = {
  /** Distance between the two fingers when the gesture began. */
  startDistance: number
  /** Zoom in force when the gesture began. */
  startZoom: number
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return DEFAULT_ZOOM
  return Math.min(MAX_MONTH_ZOOM, Math.max(MIN_MONTH_ZOOM, zoom))
}

export function touchDistance(first: TouchPointLike, second: TouchPointLike): number {
  return Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY)
}

/**
 * Begins a pinch, or returns null when this is not one.
 *
 * Two fingers that land in exactly the same place give a zero baseline, which
 * would make every later ratio infinite; that is refused rather than clamped.
 */
export function beginPinch(touches: TouchPointLike[], currentZoom: number): PinchState | null {
  if (touches.length !== 2) return null
  const distance = touchDistance(touches[0], touches[1])
  if (distance <= 0) return null
  return { startDistance: distance, startZoom: clampZoom(currentZoom) }
}

/**
 * The zoom for the current finger positions, or null when the gesture no
 * longer applies — a finger lifted, or a third arrived.
 */
export function zoomForPinch(state: PinchState | null, touches: TouchPointLike[]): number | null {
  if (!state || touches.length !== 2) return null
  const distance = touchDistance(touches[0], touches[1])
  if (distance <= 0) return null
  return clampZoom(state.startZoom * (distance / state.startDistance))
}

/** Zoom is per-device, so it is remembered locally and never synced. */
const STORAGE_KEY = 'scholarcal:mobile-month-zoom'

export function readStoredZoom(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_ZOOM
    const parsed = Number.parseFloat(raw)
    return Number.isFinite(parsed) ? clampZoom(parsed) : DEFAULT_ZOOM
  } catch {
    // Private mode and blocked site data both throw here; the grid still works.
    return DEFAULT_ZOOM
  }
}

export function storeZoom(zoom: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(clampZoom(zoom)))
  } catch {
    // Not remembering the zoom is not a reason to fail the gesture.
  }
}
