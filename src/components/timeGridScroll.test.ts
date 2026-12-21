import { describe, expect, it } from 'vitest'
import { initialTimeGridScrollTop, preserveTimeGridCenterScrollTop } from './timeGridScroll'

describe('initialTimeGridScrollTop', () => {
  it('clamps near-midnight views to the top', () => {
    expect(initialTimeGridScrollTop(30, 64)).toBe(0)
  })

  it('places one hour before now at the top', () => {
    expect(initialTimeGridScrollTop(9 * 60 + 30, 64)).toBe(8.5 * 64)
  })

  it('clamps late night views to the final full-hour slot', () => {
    expect(initialTimeGridScrollTop(24 * 60 + 30, 64)).toBe(23 * 64)
  })
})

describe('preserveTimeGridCenterScrollTop', () => {
  it('keeps the same hour at the viewport center while zooming in', () => {
    const scrollTop = 8 * 64
    const viewportHeight = 10 * 64
    const result = preserveTimeGridCenterScrollTop(scrollTop, viewportHeight, 64, 96)

    const previousCenteredHour = (scrollTop + viewportHeight / 2) / 64
    const nextCenteredHour = (result + viewportHeight / 2) / 96
    expect(nextCenteredHour).toBe(previousCenteredHour)
  })

  it('keeps the same hour at the viewport center while zooming out', () => {
    const scrollTop = 10 * 96
    const viewportHeight = 480
    const result = preserveTimeGridCenterScrollTop(scrollTop, viewportHeight, 96, 48)

    expect((result + viewportHeight / 2) / 48).toBe((scrollTop + viewportHeight / 2) / 96)
  })

  it('clamps at the top when the centered time cannot be preserved', () => {
    expect(preserveTimeGridCenterScrollTop(0, 640, 104, 44)).toBe(0)
  })

  it('clamps at the bottom of the resized grid', () => {
    const viewportHeight = 480
    const result = preserveTimeGridCenterScrollTop(10_000, viewportHeight, 64, 44)
    expect(result).toBe(24 * 44 - viewportHeight)
  })

  it('returns zero for invalid layout measurements', () => {
    expect(preserveTimeGridCenterScrollTop(100, 400, 0, 64)).toBe(0)
    expect(preserveTimeGridCenterScrollTop(Number.NaN, 400, 64, 96)).toBe(0)
  })
})
