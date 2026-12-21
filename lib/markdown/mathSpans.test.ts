import { describe, expect, it } from 'vitest'

import { extractMath, mathPlaceholder, restoreMath } from './mathSpans'

const render = (span: { latex: string; display: boolean }) =>
  `<${span.display ? 'div' : 'span'}>${span.latex}</${span.display ? 'div' : 'span'}>`

describe('extractMath', () => {
  it('TC-MATH-01: reads every spelling the model actually uses', () => {
    // It picks whichever it feels like, and the paren form is its usual choice.
    const cases: Array<[string, string, boolean]> = [
      ['a \\(x^2\\) b', 'x^2', false],
      ['a \\[x^2\\] b', 'x^2', true],
      ['a $x^2$ b', 'x^2', false],
      ['a $$x^2$$ b', 'x^2', true],
    ]
    for (const [input, latex, display] of cases) {
      const { spans } = extractMath(input)
      expect(spans).toEqual([{ latex, display }])
    }
  })

  it('TC-MATH-02: reads $$ as one display formula, not two empty inline ones', () => {
    const { spans } = extractMath('$$E = mc^2$$')
    expect(spans).toHaveLength(1)
    expect(spans[0].display).toBe(true)
  })

  it('TC-MATH-03: leaves two prices in a sentence alone', () => {
    // "$5,900 … roughly $1" is not a formula, but the pattern matches happily
    // from the first dollar sign to the second.
    const input = 'We put $5,900 in at 7%. Then roughly $1 more.'
    const { text, spans } = extractMath(input)
    expect(spans).toHaveLength(0)
    expect(text).toBe(input)
  })

  it('TC-MATH-04: trusts the paren spelling even when it reads like prose', () => {
    // Unlike `$`, `\(…\)` is unambiguous — nobody writes it by accident.
    const { spans } = extractMath('\\(a = 1. And then b = 2, which is a long one\\)')
    expect(spans).toHaveLength(1)
  })

  it('TC-MATH-05: leaves a placeholder markdown processing cannot damage', () => {
    // Bold, italic and list rules run over this text next; a marker containing
    // `$`, `*` or `_` would be chewed through.
    const { text } = extractMath('slope \\(m=\\frac{a}{b}\\) here')
    expect(text).not.toMatch(/[$*_{}\\]/)
    expect(text).toContain(mathPlaceholder(0).trim())
  })

  it('TC-MATH-06: ignores an empty formula rather than emitting a blank span', () => {
    const input = 'nothing $$   $$ here'
    expect(extractMath(input).spans).toHaveLength(0)
  })
})

describe('restoreMath', () => {
  it('TC-MATH-07: puts each formula back where it came from', () => {
    const { text, spans } = extractMath('first \\(a\\) then \\[b\\] done')
    expect(restoreMath(text, spans, render)).toBe('first <span>a</span> then <div>b</div> done')
  })

  it('TC-MATH-08: survives the same formula appearing twice', () => {
    const { text, spans } = extractMath('\\(x\\) and \\(x\\)')
    const restored = restoreMath(text, spans, render)
    expect(restored).toBe('<span>x</span> and <span>x</span>')
  })
})
