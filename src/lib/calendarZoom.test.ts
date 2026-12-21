import { describe, expect, it } from 'vitest'
import {
  MAX_DAY_SLOT_HEIGHT,
  MAX_MONTH_ZOOM,
  MAX_WEEK_SLOT_HEIGHT,
  MIN_DAY_SLOT_HEIGHT,
  MIN_MONTH_ZOOM,
  MIN_WEEK_SLOT_HEIGHT,
  zoomFromPinch,
  zoomFromWheel,
} from './calendarZoom'

describe('calendarZoom', () => {
  it('exports bounds that include every supported calendar density', () => {
    expect(MIN_MONTH_ZOOM).toBeLessThan(0.8)
    expect(MAX_MONTH_ZOOM).toBe(2)
    expect([MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT]).toEqual([44, 104])
    expect([MIN_DAY_SLOT_HEIGHT, MAX_DAY_SLOT_HEIGHT]).toEqual([44, 112])
  })

  it('derives pinch zoom from the full gesture distance ratio', () => {
    expect(zoomFromPinch(1, 100, 125, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)).toBe(1.25)
    expect(zoomFromPinch(64, 100, 75, MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT)).toBe(48)
  })

  it('is cadence-independent and returns exactly to the starting zoom', () => {
    const direct = zoomFromPinch(1, 100, 150, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)

    // Intermediate touchmove events must not become the basis of later math.
    zoomFromPinch(1, 100, 110, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)
    zoomFromPinch(1, 100, 130, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)
    const afterIntermediateEvents = zoomFromPinch(1, 100, 150, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)

    expect(afterIntermediateEvents).toBe(direct)
    expect(zoomFromPinch(1, 100, 100, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)).toBe(1)
  })

  it('clamps pinch zoom at both bounds', () => {
    expect(zoomFromPinch(1, 100, 10, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)).toBe(MIN_MONTH_ZOOM)
    expect(zoomFromPinch(1, 100, 300, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)).toBe(MAX_MONTH_ZOOM)
  })

  it('ignores incomplete or invalid pinch measurements', () => {
    expect(zoomFromPinch(1, 0, 120, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)).toBe(1)
    expect(zoomFromPinch(1, 100, Number.NaN, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)).toBe(1)
  })

  it('zooms in for wheel-up and out for wheel-down', () => {
    expect(zoomFromWheel(1, -100, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)).toBeGreaterThan(1)
    expect(zoomFromWheel(1, 100, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)).toBeLessThan(1)
  })

  it('applies proportional wheel scaling to time-grid slot heights', () => {
    const monthRatio = zoomFromWheel(1, -50, MIN_MONTH_ZOOM, MAX_MONTH_ZOOM)
    const weekRatio = zoomFromWheel(64, -50, MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT) / 64

    expect(weekRatio).toBeCloseTo(monthRatio, 10)
  })

  it('clamps large wheel deltas and ignores invalid deltas', () => {
    expect(zoomFromWheel(64, 10_000, MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT)).toBe(MIN_WEEK_SLOT_HEIGHT)
    expect(zoomFromWheel(64, -10_000, MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT)).toBe(MAX_WEEK_SLOT_HEIGHT)
    expect(zoomFromWheel(64, Number.MAX_VALUE, MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT)).toBe(MIN_WEEK_SLOT_HEIGHT)
    expect(zoomFromWheel(64, -Number.MAX_VALUE, MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT)).toBe(MAX_WEEK_SLOT_HEIGHT)
    expect(zoomFromWheel(64, Number.NaN, MIN_WEEK_SLOT_HEIGHT, MAX_WEEK_SLOT_HEIGHT)).toBe(64)
  })
})
