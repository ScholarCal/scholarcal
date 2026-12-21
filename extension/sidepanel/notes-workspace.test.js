import { describe, expect, it, vi } from 'vitest';
import '../shared/note-document.js';
import './notes-workspace.js';

const utils = globalThis.ScholarCalNotesWorkspaceTestUtils;

describe('extension notes workspace model', () => {
  it('builds a safe first-class note path and encodes the identifier', () => {
    expect(utils.notePath(null)).toBe('/notes');
    expect(utils.notePath('note-1')).toBe('/notes?id=note-1');
    expect(utils.notePath('note&view=evil')).toBe('/notes?id=note%26view%3Devil');
  });

  it('uses only first-class note identifiers from API responses', () => {
    expect(utils.noteIdFromPayload({ note: { id: 'new-note' } })).toBe('new-note');
    expect(utils.noteIdFromPayload({ note_id: 'imported-note' })).toBe('imported-note');
    expect(utils.noteIdFromPayload({ id: 'listed-note' })).toBe('listed-note');
    expect(utils.noteIdFromPayload({ meeting_id: 'legacy-meeting' })).toBeNull();
  });

  it('keeps every valid note in an API page', () => {
    const notes = Array.from({ length: 10 }, (_, index) => ({ id: `note-${index}`, title: `Note ${index}` }));
    expect(utils.notesFromPayload({ notes: [null, { title: 'Missing id' }, ...notes] })).toHaveLength(10);
    expect(utils.notesFromPayload({ notes: 'not-an-array' })).toEqual([]);
  });

  it('surfaces worker and API errors instead of hiding them behind a generic note error', () => {
    expect(utils.responseError(
      { error: 'Could not reach ScholarCal at https://scholarcal.com.' },
      'Fallback',
    )).toBe('Could not reach ScholarCal at https://scholarcal.com.');
    expect(utils.responseError(
      { data: { error: 'Deploy the latest server.' } },
      'Fallback',
    )).toBe('Deploy the latest server.');
    expect(utils.responseError(null, 'Fallback')).toBe('Fallback');
  });

  it('routes typed note limits through the shared upgrade surface', () => {
    const previous = globalThis.ScholarCalUpgrade;
    const upgradeContainer = {};
    const render = vi.fn(() => true);
    globalThis.ScholarCalUpgrade = { render };
    const response = {
      status: 429,
      data: {
        error: 'Weekly usage limit reached',
        code: 'USAGE_LIMIT_REACHED',
        feature: 'notes_created',
      },
    };
    const root = { querySelector: vi.fn(() => upgradeContainer) };

    try {
      expect(utils.showUsageLimit(root, response)).toBe(true);
      expect(render).toHaveBeenCalledWith(upgradeContainer, response, 'notes_created');
    } finally {
      if (previous === undefined) delete globalThis.ScholarCalUpgrade;
      else globalThis.ScholarCalUpgrade = previous;
    }
  });

  it('converts plain text into minimal Tiptap JSON without interpreting markup', () => {
    expect(utils.plainTextDocument('First line\n\n$x^2$ <script>')).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'First line' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: '$x^2$ <script>' }] },
      ],
    });
  });

  it('creates native notes but keeps pasted providers on the confirmed import path', () => {
    const nativeSave = utils.saveMessage({
      provider: 'scholarcal',
      title: 'Native note',
      courseName: 'Math',
      dateValue: '',
      notesMarkdown: 'Plain text',
      transcriptText: '',
    });
    expect(nativeSave.message.type).toBe('CREATE_NOTE');
    expect(nativeSave.message.note.content_json.type).toBe('doc');
    expect(nativeSave.message.note).not.toHaveProperty('content_markdown');
    expect(nativeSave.message.note.client_mutation_id).toMatch(/^[0-9a-f-]{36}$/i);

    const importedSave = utils.saveMessage({
      provider: 'bettercampus',
      title: 'Imported note',
      courseName: '',
      dateValue: '2026-07-15',
      notesMarkdown: 'User-pasted content',
      transcriptText: '[00:01] Intro',
    });
    expect(importedSave.message).toMatchObject({
      type: 'IMPORT_NOTE',
      note: {
        source: { provider: 'bettercampus' },
        notes_markdown: 'User-pasted content',
        transcript_text: '[00:01] Intro',
        user_confirmed_import: true,
      },
    });
  });
});
