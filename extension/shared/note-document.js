/**
 * Shared note-document helper for extension surfaces (side panel + popup).
 * /api/notes accepts a TipTap/ProseMirror document, not raw text, so plain
 * text is wrapped one paragraph per line before it is sent.
 */
(function initNoteDocument(globalScope) {
  'use strict';

  function plainTextDocument(value) {
    const lines = String(value || '').replace(/\r\n?/g, '\n').split('\n');
    return {
      type: 'doc',
      content: lines.map((line) => ({
        type: 'paragraph',
        ...(line ? { content: [{ type: 'text', text: line }] } : {}),
      })),
    };
  }

  globalScope.ScholarCalNoteDocument = Object.freeze({ plainTextDocument });
})(typeof self !== 'undefined' ? self : globalThis);
