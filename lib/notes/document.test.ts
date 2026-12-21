import { describe, expect, it } from 'vitest'
import {
  MAX_NOTE_FORMULA_LENGTH,
  NoteDocumentValidationError,
  markdownToNoteDocument,
  normalizeNoteDocument,
  noteDocumentToMarkdown,
  noteDocumentToPlainText,
} from './document'

describe('note document normalization', () => {
  it('round-trips representative Tiptap v3 JSON and preserves LaTeX exactly', () => {
    const latex = String.raw`\frac{-b \pm \sqrt{b^2-4ac}}{2a}`
    const blockLatex = String.raw`\int_0^1 x^2\,dx = \frac{1}{3}`
    const actualTiptapJson = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { textAlign: null },
          content: [
            { type: 'text', text: 'Use ' },
            { type: 'inlineMath', attrs: { latex } },
            { type: 'text', text: ' here', marks: [{ type: 'bold' }] },
          ],
        },
        {
          type: 'orderedList',
          attrs: { start: 1, type: null },
          content: [{
            type: 'listItem',
            content: [{ type: 'paragraph', attrs: { textAlign: null }, content: [{ type: 'text', text: 'First' }] }],
          }],
        },
        { type: 'blockMath', attrs: { latex: blockLatex } },
      ],
    }

    const normalized = normalizeNoteDocument(actualTiptapJson)

    expect(normalized.content?.[0]).not.toHaveProperty('attrs')
    expect(normalized.content?.[1]?.attrs).toEqual({ start: 1 })
    expect(normalized.content?.[0]?.content?.[1]?.attrs?.latex).toBe(latex)
    expect(normalized.content?.[2]?.attrs?.latex).toBe(blockLatex)
    expect(noteDocumentToPlainText(normalized)).toContain(`$${latex}$`)
    expect(noteDocumentToMarkdown(normalized)).toContain(`$$\n${blockLatex}\n$$`)
  })

  it('accepts only safe link protocols and normalizes blank-target protection', () => {
    const safe = normalizeNoteDocument({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text',
          text: 'source',
          marks: [{
            type: 'link',
            attrs: {
              href: 'https://example.edu/math',
              target: '_blank',
              rel: 'noopener noreferrer nofollow',
              class: null,
              title: null,
            },
          }],
        }],
      }],
    })
    expect(safe.content?.[0]?.content?.[0]?.marks?.[0]?.attrs).toEqual({
      href: 'https://example.edu/math',
      target: '_blank',
      rel: 'noopener noreferrer nofollow',
    })

    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'bad', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }],
    })).toThrow(/unsafe/)
  })

  it('accepts TableKit cell attributes and exports a valid aligned GFM table', () => {
    const normalized = normalizeNoteDocument({
      type: 'doc',
      content: [{
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableHeader',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Term' }] }],
              },
              {
                type: 'tableHeader',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Value' }] }],
              },
            ],
          },
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: null },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x | y' }] }],
              },
              {
                type: 'tableCell',
                attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'right' },
                content: [{ type: 'paragraph', content: [{ type: 'text', text: '42' }] }],
              },
            ],
          },
        ],
      }],
    })

    expect(normalized.content?.[0]?.content?.[0]?.content?.[0]).not.toHaveProperty('attrs')
    expect(normalized.content?.[0]?.content?.[0]?.content?.[1]?.attrs).toEqual({ align: 'right' })
    expect(noteDocumentToMarkdown(normalized)).toBe([
      '| Term | Value |',
      '| --- | ---: |',
      '| x \\| y | 42 |',
    ].join('\n'))
  })

  it('rejects unknown nodes, oversized formulas, and pathological nesting', () => {
    expect(() => normalizeNoteDocument({ type: 'doc', content: [{ type: 'iframe', attrs: { src: 'https://evil.test' } }] }))
      .toThrow(NoteDocumentValidationError)
    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{ type: 'blockMath', attrs: { latex: 'x'.repeat(MAX_NOTE_FORMULA_LENGTH + 1) } }],
    })).toThrow(/too long/)

    let nested: Record<string, unknown> = { type: 'paragraph' }
    for (let index = 0; index < 60; index += 1) nested = { type: 'blockquote', content: [nested] }
    expect(() => normalizeNoteDocument({ type: 'doc', content: [nested] })).toThrow(/nested too deeply/)
  })

  it('rejects empty containers and list items that do not start with a paragraph', () => {
    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{ type: 'blockquote', content: [] }],
    })).toThrow(/content may not be empty/)

    for (const cellType of ['tableCell', 'tableHeader']) {
      expect(() => normalizeNoteDocument({
        type: 'doc',
        content: [{
          type: 'table',
          content: [{ type: 'tableRow', content: [{ type: cellType, content: [] }] }],
        }],
      })).toThrow(/content may not be empty/)
    }

    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [] }] }],
    })).toThrow(/content may not be empty/)
    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{
        type: 'bulletList',
        content: [{ type: 'listItem', content: [{ type: 'heading', attrs: { level: 2 } }] }],
      }],
    })).toThrow(/must start with a paragraph/)

    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{ type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [] }] }],
    })).toThrow(/content may not be empty/)
    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{
        type: 'taskList',
        content: [{
          type: 'taskItem',
          attrs: { checked: false },
          content: [{ type: 'heading', attrs: { level: 2 } }],
        }],
      }],
    })).toThrow(/must start with a paragraph/)
  })

  it('rejects marks that conflict with Tiptap schemas', () => {
    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{
        type: 'codeBlock',
        content: [{ type: 'text', text: 'const answer = 42', marks: [{ type: 'bold' }] }],
      }],
    })).toThrow(/inside codeBlock may not have marks/)

    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{ type: 'text', text: 'ambiguous', marks: [{ type: 'code' }, { type: 'bold' }] }],
      }],
    })).toThrow(/code cannot be combined/)

    expect(() => normalizeNoteDocument({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{ type: 'text', text: 'impossible', marks: [{ type: 'superscript' }, { type: 'subscript' }] }],
      }],
    })).toThrow(/mutually exclusive/)
  })

  it('bridges imported Markdown into editable math and code nodes', () => {
    const document = markdownToNoteDocument([
      '# Calculus',
      '',
      'Euler wrote $e^{i\\pi}+1=0$.',
      '',
      '$$',
      String.raw`\sum_{n=1}^{\infty} \frac{1}{n^2}`,
      '$$',
      '',
      '```ts',
      'const answer = 42',
      '```',
    ].join('\n'))

    expect(document.content?.map((node) => node.type)).toEqual(['heading', 'paragraph', 'blockMath', 'codeBlock'])
    expect(document.content?.[1]?.content?.some((node) => node.type === 'inlineMath')).toBe(true)
    expect(document.content?.[2]?.attrs?.latex).toContain('\\sum')
  })

  it('turns markdown bullets into a list rather than one run-on paragraph', () => {
    // Every meeting summary is bullets under headings. Without list parsing the
    // whole section collapsed into a single paragraph joined by hard breaks,
    // which is what made ported summaries unreadable.
    const document = markdownToNoteDocument([
      '## Key Concepts',
      '- Static sites can poll APIs.',
      '* Dynamic sites render per request.',
      '+ Caching reduces load.',
    ].join('\n'))

    expect(document.content?.map((node) => node.type)).toEqual(['heading', 'bulletList'])
    const items = document.content?.[1]?.content ?? []
    expect(items).toHaveLength(3)
    // The validator requires a list item to open with a paragraph.
    expect(items[0]?.type).toBe('listItem')
    expect(items[0]?.content?.[0]?.type).toBe('paragraph')
    expect(items[2]?.content?.[0]?.content?.[0]?.text).toBe('Caching reduces load.')
  })

  it('keeps numbered steps ordered, and remembers where they start', () => {
    const document = markdownToNoteDocument(['3. Third', '4) Fourth'].join('\n'))
    expect(document.content?.[0]?.type).toBe('orderedList')
    expect(document.content?.[0]?.attrs?.start).toBe(3)
    expect(document.content?.[0]?.content).toHaveLength(2)
  })

  it('does not let a paragraph swallow the list that follows it', () => {
    const document = markdownToNoteDocument(['Before the list:', '- an item'].join('\n'))
    expect(document.content?.map((node) => node.type)).toEqual(['paragraph', 'bulletList'])
  })

  it('treats a blank line between items as spacing, not the end of the list', () => {
    const document = markdownToNoteDocument(['- one', '', '- two'].join('\n'))
    expect(document.content?.map((node) => node.type)).toEqual(['bulletList'])
    expect(document.content?.[0]?.content).toHaveLength(2)
  })

  it('round-trips a list back to the markdown it came from', () => {
    const markdown = '## Steps\n\n- One\n- Two'
    expect(noteDocumentToMarkdown(markdownToNoteDocument(markdown)).trim()).toBe(markdown)
  })

  it('renders backticked code as code, not as literal backticks', () => {
    // The summaries are full of `html`, `head` and `src`. Leaving the backticks
    // as characters made the note read exactly like the raw markdown it
    // replaces.
    const document = markdownToNoteDocument('A doctype, `html`, and `body` sections.')
    const parts = document.content?.[0]?.content ?? []
    const code = parts.filter((node) => node.marks?.some((mark) => mark.type === 'code'))

    expect(code.map((node) => node.text)).toEqual(['html', 'body'])
    expect(parts[0]?.text).toBe('A doctype, ')
  })

  it('reads bold, and leaves snake_case alone', () => {
    // Underscores are far more likely to be identifiers than emphasis in the
    // technical text these notes carry.
    const document = markdownToNoteDocument('**Important** for user_id and file_name.')
    const parts = document.content?.[0]?.content ?? []

    expect(parts[0]?.marks?.[0]?.type).toBe('bold')
    expect(parts[0]?.text).toBe('Important')
    expect(parts[1]?.text).toContain('user_id and file_name')
  })

  it('keeps inline math working alongside the new marks', () => {
    const document = markdownToNoteDocument('Energy is $E = mc^2$ and `code` too.')
    const parts = document.content?.[0]?.content ?? []
    expect(parts.some((node) => node.type === 'inlineMath')).toBe(true)
    expect(parts.some((node) => node.marks?.some((mark) => mark.type === 'code'))).toBe(true)
  })

  it('round-trips code and bold back to the markdown they came from', () => {
    const markdown = 'A doctype, `html`, and **bold** text.'
    expect(noteDocumentToMarkdown(markdownToNoteDocument(markdown)).trim()).toBe(markdown)
  })

  it("reads LaTeX's own delimiters, which is how the summaries are written", () => {
    // Only `$…$` was recognised, so a formula reached the reader as its own
    // source code.
    const document = markdownToNoteDocument([
      'Slope is \\(m=\\frac{y_2-y_1}{x_2-x_1}\\) for two points.',
      '',
      '\\[ y - y_1 = m(x - x_1) \\]',
    ].join('\n'))

    expect(document.content?.map((node) => node.type)).toEqual(['paragraph', 'blockMath'])
    const inline = (document.content?.[0]?.content ?? []).find((node) => node.type === 'inlineMath')
    expect(inline?.attrs?.latex).toBe('m=\\frac{y_2-y_1}{x_2-x_1}')
    expect(document.content?.[1]?.attrs?.latex).toBe('y - y_1 = m(x - x_1)')
  })

  it('does not turn two prices in a sentence into one enormous formula', () => {
    // "$5,900 … roughly $1" matched from the first dollar sign to the second and
    // swallowed four sentences of a transcript as maths.
    const document = markdownToNoteDocument(
      'We put $5,900 into savings at 7%. So which formula? The first one. We make roughly $1 more.',
    )
    const parts = document.content?.[0]?.content ?? []
    expect(parts.some((node) => node.type === 'inlineMath')).toBe(false)
    expect(parts.map((node) => node.text).join('')).toContain('$5,900')
  })

  it('still reads compact $…$ maths', () => {
    const document = markdownToNoteDocument('Slope is $m=\\frac{a}{b}$ here.')
    const parts = document.content?.[0]?.content ?? []
    expect(parts.find((node) => node.type === 'inlineMath')?.attrs?.latex).toBe('m=\\frac{a}{b}')
  })
})
