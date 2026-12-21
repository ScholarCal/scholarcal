import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  beginPinch,
  clampZoom,
  touchDistance,
  zoomForPinch,
} from './pinchZoom'
import {
  eventChipFontSize,
  eventChipLines,
  zoomToDensityLevel,
} from '../../../src/components/monthViewDensity'

const at = (x: number, y: number) => ({ clientX: x, clientY: y })

describe('pinch zoom', () => {
  it('TC-PZ-1: two fingers 100px apart begin a pinch', () => {
    const state = beginPinch([at(0, 0), at(100, 0)], 1)
    expect(state).toEqual({ startDistance: 100, startZoom: 1 })
  })

  it('TC-PZ-2: spreading zooms in, pinching zooms out, proportionally', () => {
    const state = beginPinch([at(0, 0), at(100, 0)], 1)
    expect(zoomForPinch(state, [at(0, 0), at(120, 0)])).toBeCloseTo(1.2)
    expect(zoomForPinch(state, [at(0, 0), at(80, 0)])).toBeCloseTo(0.8)
  })

  it('TC-PZ-3: zoom continues from where the last gesture left it', () => {
    const state = beginPinch([at(0, 0), at(100, 0)], 1.2)
    expect(zoomForPinch(state, [at(0, 0), at(100, 0)])).toBeCloseTo(1.2)
  })

  it('TC-PZ-4: a hard pinch cannot push the grid past its usable range', () => {
    const state = beginPinch([at(0, 0), at(100, 0)], 1)
    expect(zoomForPinch(state, [at(0, 0), at(1000, 0)])).toBe(MAX_ZOOM)
    expect(zoomForPinch(state, [at(0, 0), at(1, 0)])).toBe(MIN_ZOOM)
  })

  it('TC-PZ-5: one finger, three fingers, or none is not a pinch', () => {
    expect(beginPinch([at(0, 0)], 1)).toBeNull()
    expect(beginPinch([], 1)).toBeNull()
    expect(beginPinch([at(0, 0), at(10, 0), at(20, 0)], 1)).toBeNull()

    const state = beginPinch([at(0, 0), at(100, 0)], 1)
    // A finger lifting mid-gesture must end it, not scale by a stale baseline.
    expect(zoomForPinch(state, [at(0, 0)])).toBeNull()
    expect(zoomForPinch(state, [at(0, 0), at(50, 0), at(90, 0)])).toBeNull()
  })

  it('TC-PZ-6: two fingers in the same place do not divide by zero', () => {
    expect(beginPinch([at(40, 40), at(40, 40)], 1)).toBeNull()
    const state = beginPinch([at(0, 0), at(100, 0)], 1)
    expect(zoomForPinch(state, [at(7, 7), at(7, 7)])).toBeNull()
  })

  it('TC-PZ-7: a gesture that never started changes nothing', () => {
    expect(zoomForPinch(null, [at(0, 0), at(100, 0)])).toBeNull()
  })

  it('TC-PZ-8: distance is measured in both axes', () => {
    expect(touchDistance(at(0, 0), at(3, 4))).toBe(5)
  })

  it('TC-PZ-9: a nonsense zoom falls back rather than breaking the grid', () => {
    expect(clampZoom(Number.NaN)).toBe(DEFAULT_ZOOM)
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(DEFAULT_ZOOM)
    expect(clampZoom(0)).toBe(MIN_ZOOM)
  })
})

describe('zoom spends height on characters, not bigger type', () => {
  it('TC-PZ-10: chip type shrinks as the calendar zooms in', () => {
    // The first version scaled chip font *up* with the cell, so a taller chip
    // showed the same few letters in a bigger font and titles still read as
    // truncated. Zooming in must make the type smaller, never larger.
    const sizes = [1, 1.25, 1.5, 2].map((zoom) =>
      eventChipFontSize(zoomToDensityLevel(zoom), true, zoom))
    for (let i = 1; i < sizes.length; i += 1) {
      expect(sizes[i]).toBeLessThanOrEqual(sizes[i - 1])
    }
    expect(sizes[sizes.length - 1]).toBeLessThan(sizes[0])
  })

  it('TC-PZ-11: titles gain lines to wrap once there is room to read them', () => {
    expect(eventChipLines(zoomToDensityLevel(1), 1)).toBe(1)
    expect(eventChipLines(zoomToDensityLevel(1.25), 1.25)).toBeGreaterThan(1)
    expect(eventChipLines(zoomToDensityLevel(2), 2)).toBeGreaterThan(
      eventChipLines(zoomToDensityLevel(1.25), 1.25))
  })

  it('TC-PZ-12: the app reaches the same zoom range the curve is written for', () => {
    expect(MIN_ZOOM).toBe(0.7)
    expect(MAX_ZOOM).toBe(2)
  })
})
