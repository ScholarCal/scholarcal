import { describe, expect, it } from 'vitest'

import { normalizeNoteDocument as normalizeCanonicalNoteDocument } from '../../../lib/notes/document'

import {
  noteDocumentPlainText,
  noteDocumentToMarkdown,
  normalizeNoteDocument,
  sanitizeNoteDocumentForSave,
  textToNoteDocument,
} from './noteDocument'

describe('ScholarCal note documents', () => {
  it('keeps inline and display LaTeX as portable raw node attributes', () => {
    const document = normalizeNoteDocument({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Einstein wrote ' },
            { type: 'inlineMath', attrs: { latex: 'E = mc^2' } },
            { type: 'text', text: '.' },
          ],
        },
        { type: 'blockMath', attrs: { latex: '\\int_a^b f(x)\\,dx' } },
      ],
    })

    expect(document.content?.[0]?.content?.[1]?.attrs?.latex).toBe('E = mc^2')
    expect(document.content?.[1]?.attrs?.latex).toBe('\\int_a^b f(x)\\,dx')
    expect(noteDocumentToMarkdown(document)).toBe(
      'Einstein wrote $E = mc^2$.\n\n$$\n\\int_a^b f(x)\\,dx\n$$',
    )
    expect(noteDocumentPlainText(document)).toContain('E = mc^2')
  })

  it('serializes headings, formatted text, and task lists to portable Markdown', () => {
    const markdown = noteDocumentToMarkdown({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Review' }] },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Important', marks: [{ type: 'bold' }, { type: 'italic' }] }],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: true },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Practice proofs' }] }],
            },
          ],
        },
      ],
    })

    expect(markdown).toContain('## Review')
    expect(markdown).toContain('_**Important**_')
    expect(markdown).toContain('- [x] Practice proofs')
  })

  it('exports aligned GFM tables and portable highlight, super, and subscript marks', () => {
    const markdown = noteDocumentToMarkdown({
      type: 'doc',
      content: [
        {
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
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'center' },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Meaning' }] }],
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
                  attrs: { colspan: 1, rowspan: 1, colwidth: null, align: 'center' },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'sum' }] }],
                },
              ],
            },
          ],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'key', marks: [{ type: 'highlight' }] },
            { type: 'text', text: '2', marks: [{ type: 'superscript' }] },
            { type: 'text', text: 'n', marks: [{ type: 'subscript' }] },
          ],
        },
      ],
    })

    expect(markdown).toBe([
      '| Term | Meaning |',
      '| --- | :---: |',
      '| x \\| y | sum |',
      '',
      '==key==<sup>2</sup><sub>n</sub>',
    ].join('\n'))
  })

  it('recovers plain imported text and malformed JSON without losing paragraphs', () => {
    expect(normalizeNoteDocument('{not json}')).toEqual(textToNoteDocument('{not json}'))
    const document = textToNoteDocument('First line\ncontinued\n\nSecond paragraph')
    expect(document.content).toHaveLength(2)
    expect(document.content?.[0]?.content?.some((node) => node.type === 'hardBreak')).toBe(true)
  })

  it('removes Tiptap-only and unsafe link attributes before autosave', () => {
    const document = sanitizeNoteDocumentForSave({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Safe',
            marks: [{
              type: 'link',
              attrs: {
                href: 'https://scholarcal.app/notes',
                target: '_blank',
                rel: 'custom',
                class: null,
                title: null,
              },
            }],
          },
          {
            type: 'text',
            text: ' unsafe',
            marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
          },
        ],
      }],
    })

    expect(document.content?.[0]?.content?.[0]?.marks).toEqual([{
      type: 'link',
      attrs: {
        href: 'https://scholarcal.app/notes',
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
      },
    }])
    expect(document.content?.[0]?.content?.[1]?.marks).toEqual([])
    expect(() => normalizeCanonicalNoteDocument(document)).not.toThrow()
  })
})
