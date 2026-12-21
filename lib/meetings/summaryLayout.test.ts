import { describe, expect, it } from 'vitest'
import { MEETING_SUMMARY_LAYOUT, SummaryLayout } from './summaryLayout'

const LAYOUT_HEADINGS = ['Key Concepts', 'Worked Examples', 'Quick Checks']

function headingsOf(markdown: string): string[] {
  return markdown.split('\n').filter((line) => line.startsWith('## ')).map((line) => line.slice(3))
}

describe('MTG-010 fixed summary layout', () => {
  it('TC-MTG-SUM-12: every summary uses Key Concepts, Worked Examples, Quick Checks in that order', () => {
    expect(MEETING_SUMMARY_LAYOUT.headings).toEqual(LAYOUT_HEADINGS)
    const prompt = MEETING_SUMMARY_LAYOUT.promptInstructions()
    for (const heading of LAYOUT_HEADINGS) expect(prompt).toContain(`## ${heading}`)
    expect(prompt).toContain('for every recording')
    expect(prompt).toContain('Never rename, add, drop or reorder a section')
  })

  it('TC-MTG-SUM-13: a summary already in the layout is kept exactly, sub-headings included', () => {
    const markdown = [
      '## Key Concepts',
      '- Tree traversal visits every node.',
      '### Depth-first traversals',
      '  - **Pre-order** visits the root first.',
      '',
      '## Worked Examples',
      '- Walk a three-node tree in order.',
      '',
      '## Quick Checks',
      '- Which traversal prints a sorted BST?',
    ].join('\n')
    expect(MEETING_SUMMARY_LAYOUT.matches(markdown)).toBe(true)
    expect(MEETING_SUMMARY_LAYOUT.conform(markdown)).toBe(markdown)
  })

  it('TC-MTG-SUM-14: a conversation-style summary is re-filed under the fixed sections from its own bullets', () => {
    // Regression (2026-12-02): an advising meeting came back as Overview /
    // Discussion / Next Steps, with no Key Concepts.
    const markdown = [
      '## Overview',
      '- The user demoed several software projects.',
      '',
      '## Discussion',
      '- The advisor suggested finding a concrete JCLO need.',
      '',
      '## Next Steps',
      '- Speak with Collette about the biggest problems.',
    ].join('\n')

    const conformed = MEETING_SUMMARY_LAYOUT.conform(markdown)

    expect(headingsOf(conformed)).toEqual(LAYOUT_HEADINGS)
    expect(conformed).not.toMatch(/## (Overview|Discussion|Next Steps)/)
    expect(conformed).toContain('- The user demoed several software projects.')
    expect(conformed).toContain('- The advisor suggested finding a concrete JCLO need.')
    expect(conformed).toContain('- Speak with Collette about the biggest problems.')
    // Empty sections say so rather than disappearing.
    expect(conformed).toContain('## Worked Examples\n- No worked examples came up in this recording.')
    expect(conformed).toContain('## Quick Checks\n- What is the main idea from this recording?')
  })

  it('TC-MTG-SUM-15: aliases, bold headings, text before the first heading and reordered sections all land in place', () => {
    const markdown = [
      'Opening line before any heading.',
      '**Review Questions**',
      '- What does L1 do to weights?',
      '# Examples',
      '- A model with low train and high test error.',
      '## Key Points',
      '- Regularization penalizes large weights.',
    ].join('\n')

    const conformed = MEETING_SUMMARY_LAYOUT.conform(markdown)

    expect(headingsOf(conformed)).toEqual(LAYOUT_HEADINGS)
    const [concepts, examples, checks] = conformed.split(/\n\n(?=## )/)
    expect(concepts).toContain('Opening line before any heading.')
    expect(concepts).toContain('- Regularization penalizes large weights.')
    expect(examples).toContain('- A model with low train and high test error.')
    expect(checks).toContain('- What does L1 do to weights?')
  })

  it('TC-MTG-SUM-16: empty input stays empty so the caller can fall back, and a layout needs sections', () => {
    expect(MEETING_SUMMARY_LAYOUT.conform('   ')).toBe('')
    expect(() => new SummaryLayout([])).toThrow()
  })
})
