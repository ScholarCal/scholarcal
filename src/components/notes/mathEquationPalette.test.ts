import katex from 'katex'
import { describe, expect, it } from 'vitest'

import { EQUATION_PALETTE, EQUATION_PALETTE_CATEGORY_IDS } from './mathEquationPalette'

describe('equation palette', () => {
  it('provides every supported category with unique, accessible entries', () => {
    expect(EQUATION_PALETTE.map((category) => category.id)).toEqual(EQUATION_PALETTE_CATEGORY_IDS)

    const ids = EQUATION_PALETTE.flatMap((category) =>
      category.items.map((entry) => `${category.id}:${entry.id}`),
    )
    expect(new Set(ids).size).toBe(ids.length)

    for (const category of EQUATION_PALETTE) {
      expect(category.label).not.toHaveLength(0)
      expect(category.description).not.toHaveLength(0)
      expect(category.items.length).toBeGreaterThanOrEqual(12)
      for (const entry of category.items) {
        expect(entry.label).not.toHaveLength(0)
        expect(entry.latex).not.toHaveLength(0)
      }
    }
  })

  it('keeps every visual preview valid KaTeX', () => {
    for (const category of EQUATION_PALETTE) {
      for (const entry of category.items) {
        expect(() => katex.renderToString(entry.previewLatex, { throwOnError: true })).not.toThrow()
      }
    }
  })

  it('marks editable structures that contain MathLive placeholders', () => {
    const templates = EQUATION_PALETTE.flatMap((category) => category.items).filter((entry) => entry.template)
    expect(templates.length).toBeGreaterThan(20)
    expect(templates.every((entry) => entry.latex.includes('#?'))).toBe(true)
  })
})
