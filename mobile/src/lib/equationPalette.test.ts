import { describe, expect, it } from 'vitest'
import { EQUATION_PALETTE, equationTemplateForRawLatex } from './equationPalette'

describe('native equation palette', () => {
  it('keeps the expected ordered, categorized Canvas-style palette', () => {
    expect(EQUATION_PALETTE.map((category) => category.id)).toEqual([
      'basic',
      'greek',
      'operators',
      'relations',
      'arrows',
      'structures',
    ])
    expect(EQUATION_PALETTE.every((category) => category.items.length >= 12)).toBe(true)
  })

  it('uses unique, accessible metadata for every template', () => {
    const items = EQUATION_PALETTE.flatMap((category) => category.items)
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length)
    expect(items.every((item) => item.label.trim() && item.preview.trim() && item.latex.trim())).toBe(true)
  })

  it('turns MathLive cursor placeholders into editable raw LaTeX blanks', () => {
    expect(equationTemplateForRawLatex(String.raw`\frac{#?}{#?}`)).toBe(String.raw`\frac{{}}{{}}`)
    expect(equationTemplateForRawLatex(String.raw`#@^{#?}`)).toBe(String.raw`^{{}}`)
  })
})
