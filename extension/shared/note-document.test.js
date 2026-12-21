import { describe, expect, it } from 'vitest';
import './note-document.js';

const { plainTextDocument } = globalThis.ScholarCalNoteDocument;

describe('shared note document builder', () => {
  it('wraps each line in a paragraph and keeps blank lines empty', () => {
    expect(plainTextDocument('First line\r\n\r\nhttps://example.com/page')).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'First line' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'https://example.com/page' }] },
      ],
    });
  });

  it('produces a valid single-paragraph document for empty input', () => {
    expect(plainTextDocument('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });
});
