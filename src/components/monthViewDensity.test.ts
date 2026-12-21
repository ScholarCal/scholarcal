import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MONTH_LAYOUT_MODE,
  DENSITY_TOKENS,
  computeMaxVisibleEvents,
  defaultMonthLayoutModeForViewport,
  getMonthPresentation,
  zoomToDensityLevel,
  eventChipFontSize,
  eventChipLines,
  eventChipTypography,
} from './monthViewDensity'

describe('monthViewDensity', () => {
  it('maps zoom across the dense-max, dense, normal, and roomy thresholds', () => {
    expect(zoomToDensityLevel(0.79)).toBe('dense-max')
    expect(zoomToDensityLevel(0.8)).toBe('dense')
    expect(zoomToDensityLevel(0.949)).toBe('dense')
    expect(zoomToDensityLevel(0.95)).toBe('normal')
    expect(zoomToDensityLevel(1.199)).toBe('normal')
    expect(zoomToDensityLevel(1.2)).toBe('roomy')
  })

  it('keeps Comfortable and Dense independent from the shared zoom level', () => {
    expect(getMonthPresentation('comfortable', 0.9)).toEqual({
      tokenFamily: 'standard',
      isCompact: false,
      density: 'dense',
      gridMinWidth: undefined,
      wrapEventTitles: false,
    })
    expect(getMonthPresentation('dense', 0.9)).toEqual({
      tokenFamily: 'compact',
      isCompact: true,
      density: 'dense',
      gridMinWidth: undefined,
      wrapEventTitles: false,
    })
  })

  it('defaults desktop to Dense and mobile to Comfortable', () => {
    expect(DEFAULT_MONTH_LAYOUT_MODE).toBe('dense')
    expect(defaultMonthLayoutModeForViewport(false)).toBe('dense')
    expect(defaultMonthLayoutModeForViewport(true)).toBe('comfortable')
  })

  it('wraps roomy Comfortable event titles', () => {
    expect(getMonthPresentation('comfortable', 1.25)).toMatchObject({
      tokenFamily: 'standard',
      density: 'roomy',
      isCompact: false,
      wrapEventTitles: true,
    })
    // 13px text at leading-tight needs enough content height for two full
    // lines after the event chip's 3px top/bottom padding.
    expect(DENSITY_TOKENS.standard.roomy.chipHeight - 6).toBeGreaterThanOrEqual(13 * 1.25 * 2)
  })

  it('widens only Comfortable when width expansion is enabled', () => {
    expect(getMonthPresentation('comfortable', 1.35, true).gridMinWidth).toBe('135%')
    expect(getMonthPresentation('comfortable', 0.9, true).gridMinWidth).toBe('100%')
    expect(getMonthPresentation('comfortable', 1.35, false).gridMinWidth).toBeUndefined()
    expect(getMonthPresentation('dense', 1.35, true).gridMinWidth).toBeUndefined()
  })

  it('computes visible chip counts from the roomy, normal, and dense tokens', () => {
    expect(computeMaxVisibleEvents(DENSITY_TOKENS.standard.roomy)).toBe(2)
    expect(computeMaxVisibleEvents(DENSITY_TOKENS.standard.normal)).toBe(3)
    expect(computeMaxVisibleEvents(DENSITY_TOKENS.standard.dense)).toBe(4)
    expect(computeMaxVisibleEvents(DENSITY_TOKENS.compact.roomy)).toBe(2)
    expect(computeMaxVisibleEvents(DENSITY_TOKENS.compact.normal)).toBe(2)
    expect(computeMaxVisibleEvents(DENSITY_TOKENS.compact.dense)).toBe(3)
  })

  it('keeps computed chip count inside the 1..12 clamp contract', () => {
    expect(computeMaxVisibleEvents({
      cellHeight: 10,
      chipHeight: 100,
      chipGap: 4,
      dateHeaderHeight: 8,
      cellPadding: 8,
    })).toBe(1)

    expect(computeMaxVisibleEvents({
      cellHeight: 1000,
      chipHeight: 10,
      chipGap: 1,
      dateHeaderHeight: 8,
      cellPadding: 8,
    })).toBe(12)
  })
})

describe('eventChipFontSize', () => {
  const sizeAt = (zoom: number, compact: boolean) => eventChipFontSize(zoomToDensityLevel(zoom), compact, zoom)

  it('never grows while zooming in, for both token families', () => {
    for (const compact of [false, true]) {
      let previous = Number.POSITIVE_INFINITY
      for (let zoom = 1; zoom <= 2.0001; zoom += 0.05) {
        const size = sizeAt(zoom, compact)
        expect(size).toBeLessThanOrEqual(previous)
        previous = size
      }
    }
  })

  it('shrinks the type noticeably when zoomed in instead of enlarging it', () => {
    expect(sizeAt(2, false)).toBeLessThan(sizeAt(1, false))
    expect(sizeAt(2, true)).toBeLessThan(sizeAt(1, true))
    expect(sizeAt(1.5, true)).toBeLessThan(sizeAt(1, true))
    expect(sizeAt(2, false)).toBe(9)
    expect(sizeAt(2, true)).toBe(8)
  })

  it('adds title lines as zoom grows so the whole title can be read', () => {
    expect(eventChipLines('normal', 1)).toBe(1)
    expect(eventChipLines('roomy', 1.2)).toBe(2)
    expect(eventChipLines('roomy', 1.5)).toBe(3)
    expect(eventChipLines('roomy', 2)).toBe(4)
  })

  it('grows the chip to hold every line and never below the density token', () => {
    for (const family of ['standard', 'compact'] as const) {
      const compact = family === 'compact'
      for (const zoom of [1.2, 1.5, 2]) {
        const chip = eventChipTypography(DENSITY_TOKENS[family].roomy, 'roomy', compact, zoom)
        expect(chip.chipHeight - 6).toBeGreaterThanOrEqual(chip.lines * chip.fontSize * 1.25)
        expect(chip.chipHeight).toBeGreaterThanOrEqual(DENSITY_TOKENS[family].roomy.chipHeight)
      }
      const single = eventChipTypography(DENSITY_TOKENS[family].normal, 'normal', compact, 1)
      expect(single).toMatchObject({ lines: 1, chipHeight: DENSITY_TOKENS[family].normal.chipHeight })
    }
  })

  it('keeps the established sizes below the roomy threshold', () => {
    expect(sizeAt(1, false)).toBe(12)
    expect(sizeAt(1, true)).toBe(10)
    expect(sizeAt(0.85, false)).toBe(11)
    expect(sizeAt(0.7, false)).toBe(10)
  })

})
