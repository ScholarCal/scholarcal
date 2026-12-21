import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
import { DENSITY_TOKENS, computeMaxVisibleEvents, type DensityTokens } from './monthViewDensity'

describe('MonthView adaptive density', () => {
  it('keeps imported schedules in the month-calendar query', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/components/MonthView.tsx'), 'utf8')
    expect(source).not.toContain('includeScheduleUploads: false')
  })

  it('standard/normal shows baseline count (3-4)', () => {
    const max = computeMaxVisibleEvents(DENSITY_TOKENS.standard.normal)
    expect(max).toBeGreaterThanOrEqual(3)
    expect(max).toBeLessThanOrEqual(4)
  })

  it('standard/dense shows more than or equal to normal', () => {
    const normal = computeMaxVisibleEvents(DENSITY_TOKENS.standard.normal)
    const dense = computeMaxVisibleEvents(DENSITY_TOKENS.standard.dense)
    expect(dense).toBeGreaterThanOrEqual(normal)
  })

  it('standard/dense-max shows most events', () => {
    const dense = computeMaxVisibleEvents(DENSITY_TOKENS.standard.dense)
    const denseMax = computeMaxVisibleEvents(DENSITY_TOKENS.standard['dense-max'])
    expect(denseMax).toBeGreaterThanOrEqual(dense)
  })

  it('compact/normal shows fewer than standard/normal', () => {
    const standard = computeMaxVisibleEvents(DENSITY_TOKENS.standard.normal)
    const compact = computeMaxVisibleEvents(DENSITY_TOKENS.compact.normal)
    expect(compact).toBeLessThanOrEqual(standard)
  })

  it('very small cell still shows at least 1', () => {
    const tiny: DensityTokens = {
      cellHeight: 30,
      chipHeight: 18,
      chipGap: 2,
      dateHeaderHeight: 22,
      cellPadding: 10,
    }
    expect(computeMaxVisibleEvents(tiny)).toBe(1)
  })

  it('upper bound is clamped to 12', () => {
    const huge: DensityTokens = {
      cellHeight: 500,
      chipHeight: 10,
      chipGap: 1,
      dateHeaderHeight: 20,
      cellPadding: 10,
    }
    expect(computeMaxVisibleEvents(huge)).toBe(12)
  })

  it('compact/dense-max shows >= 4 events (zoom-in reveals more)', () => {
    const max = computeMaxVisibleEvents(DENSITY_TOKENS.compact['dense-max'])
    expect(max).toBeGreaterThanOrEqual(4)
  })

  it('all density modes produce positive maxVisible', () => {
    for (const mode of ['standard', 'compact'] as const) {
      for (const level of ['normal', 'dense', 'dense-max'] as const) {
        const max = computeMaxVisibleEvents(DENSITY_TOKENS[mode][level])
        expect(max).toBeGreaterThanOrEqual(1)
        expect(max).toBeLessThanOrEqual(12)
      }
    }
  })
})
