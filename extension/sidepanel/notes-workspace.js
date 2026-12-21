/**
 * ScholarCal extension notes workspace.
 *
 * This module deliberately lives in the extension side panel instead of
 * injecting a second notes editor into Canvas. Imports happen only after the
 * user pastes or exports their own content and confirms the action.
 */
(function initNotesWorkspace(globalScope) {
  'use strict';

  const DRAFT_KEY = 'scholarcal_notes_draft_v1';
  let draftTimer = null;
  let lastSavedNoteId = null;
  let pendingNativeMutationId = null;

  const SELECTORS = {
    form: '[data-sc-notes-import-form]',
    source: '[data-sc-notes-source]',
    title: '[data-sc-notes-title]',
    course: '[data-sc-notes-course]',
    date: '[data-sc-notes-date]',
    notes: '[data-sc-notes-body]',
    transcript: '[data-sc-notes-transcript]',
    confirmation: '[data-sc-notes-confirmation]',
    submit: '[data-sc-notes-submit]',
    status: '[data-sc-notes-status]',
    recorder: '[data-sc-open-recorder]',
    openAll: '[data-sc-open-all-notes]',
    openSaved: '[data-sc-open-saved-note]',
    savedActions: '[data-sc-notes-saved-actions]',
    editorTitle: '[data-sc-note-editor-title]',
    editorBody: '[data-sc-note-editor-body]',
    editorSave: '[data-sc-note-editor-save]',
    list: '[data-sc-notes-list]',
    listStatus: '[data-sc-notes-list-status]',
    upgrade: '[data-sc-notes-upgrade]',
  };

  function isSuccessful(response) {
    return response && response.status >= 200 && response.status < 300;
  }

  function responseError(response, fallback) {
    return response?.data?.error || response?.error || fallback;
  }

  function noteIdFromPayload(payload) {
    const candidate = payload?.note?.id ?? payload?.note_id ?? payload?.id;
    if (typeof candidate !== 'string') return null;
    const trimmed = candidate.trim();
    return trimmed && trimmed.length <= 200 ? trimmed : null;
  }

  function notePath(noteId) {
    if (typeof noteId !== 'string' || !noteId.trim()) return '/notes';
    return `/notes?${new URLSearchParams({ id: noteId.trim() }).toString()}`;
  }

  function notesFromPayload(payload) {
    if (!Array.isArray(payload?.notes)) return [];
    return payload.notes
      .filter((note) => note && typeof note === 'object' && noteIdFromPayload(note));
  }

  function plainTextDocument(value) {
    return globalScope.ScholarCalNoteDocument.plainTextDocument(value);
  }

  function documentText(node, depth = 0) {
    if (!node || depth > 40) return '';
    if (node.type === 'text') return String(node.text || '');
    const children = (node.content || []).map((child) => documentText(child, depth + 1)).join('');
    if (node.attrs?.latex) return String(node.attrs.latex);
    return /^(paragraph|heading|listItem|blockquote|codeBlock)$/i.test(String(node.type || '')) ? `${children}\n` : children;
  }

  function saveMessage({
    provider,
    title,
    courseName,
    dateValue,
    notesMarkdown,
    transcriptText,
  }) {
    const firstClass = provider === 'scholarcal' && !transcriptText;
    if (firstClass) {
      pendingNativeMutationId ||= crypto.randomUUID();
      return {
        firstClass,
        message: {
          type: 'CREATE_NOTE',
          note: {
            title,
            content_json: plainTextDocument(notesMarkdown),
            client_mutation_id: pendingNativeMutationId,
            ...(courseName ? { course_name: courseName } : {}),
            tags: ['extension'],
          },
        },
      };
    }

    return {
      firstClass,
      message: {
        type: 'IMPORT_NOTE',
        note: {
          title,
          ...(courseName ? { course_name: courseName } : {}),
          ...(toOccurredAt(dateValue) ? { occurred_at: toOccurredAt(dateValue) } : {}),
          source: { provider },
          ...(notesMarkdown ? { notes_markdown: notesMarkdown } : {}),
          ...(transcriptText ? { transcript_text: transcriptText } : {}),
          user_confirmed_import: true,
        },
      },
    };
  }

  function setStatus(root, message, kind = 'neutral') {
    const status = root.querySelector(SELECTORS.status);
    if (!status) return;
    status.textContent = message;
    status.dataset.kind = kind;
    status.hidden = !message;
  }

  function clearUsageLimit(root) {
    const container = root.querySelector(SELECTORS.upgrade);
    globalScope.ScholarCalUpgrade?.clear?.(container);
  }

  function showUsageLimit(root, response) {
    const container = root.querySelector(SELECTORS.upgrade);
    return Boolean(globalScope.ScholarCalUpgrade?.render?.(
      container,
      response,
      'notes_created',
    ));
  }

  function toOccurredAt(dateValue) {
    if (!dateValue) return undefined;
    const localNoon = new Date(`${dateValue}T12:00:00`);
    return Number.isNaN(localNoon.getTime()) ? undefined : localNoon.toISOString();
  }

  function readDraft(root) {
    return {
      source: root.querySelector(SELECTORS.source)?.value || 'scholarcal',
      title: root.querySelector(SELECTORS.title)?.value || '',
      course: root.querySelector(SELECTORS.course)?.value || '',
      date: root.querySelector(SELECTORS.date)?.value || '',
      notes: root.querySelector(SELECTORS.notes)?.value || '',
      transcript: root.querySelector(SELECTORS.transcript)?.value || '',
    };
  }

  function queueDraftSave(root) {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      void chrome.storage.local.set({ [DRAFT_KEY]: readDraft(root) });
    }, 300);
  }

  async function restoreDraft(root) {
    const stored = await chrome.storage.local.get(DRAFT_KEY);
    const draft = stored?.[DRAFT_KEY];
    if (!draft || typeof draft !== 'object') return;
    const values = [
      [SELECTORS.source, draft.source],
      [SELECTORS.title, draft.title],
      [SELECTORS.course, draft.course],
      [SELECTORS.date, draft.date],
      [SELECTORS.notes, draft.notes],
      [SELECTORS.transcript, draft.transcript],
    ];
    for (const [selector, value] of values) {
      const field = root.querySelector(selector);
      if (field && typeof value === 'string') field.value = value;
    }
  }

  // Render structured note data using DOM nodes, never API-supplied HTML.
  function renderDocument(node, depth = 0) {
    if (!node || depth > 40) return document.createTextNode('');
    if (node.type === 'text') {
      let result = document.createTextNode(String(node.text || ''));
      for (const mark of node.marks || []) {
        const tag = { bold: 'strong', italic: 'em', strike: 's', code: 'code', underline: 'u' }[mark.type];
        if (tag) { const wrapper = document.createElement(tag); wrapper.append(result); result = wrapper; }
      }
      return result;
    }
    const tags = { doc: 'div', paragraph: 'p', heading: 'h3', bulletList: 'ul', orderedList: 'ol', listItem: 'li', taskList: 'ul', taskItem: 'li', blockquote: 'blockquote', codeBlock: 'pre', hardBreak: 'br', horizontalRule: 'hr', table: 'table', tableRow: 'tr', tableCell: 'td', tableHeader: 'th' };
    const element = document.createElement(tags[node.type] || 'span');
    if (node.attrs?.latex) element.textContent = String(node.attrs.latex);
    if (node.type === 'image') element.textContent = node.attrs?.alt || '[Image]';
    for (const child of node.content || []) element.append(renderDocument(child, depth + 1));
    return element;
  }

  let openRequest = 0;
  async function openNotes(root, noteId = null) {
    if (!noteId) { await loadNotes(root); return; }
    const request = ++openRequest;
    const reader = root.querySelector('[data-sc-note-reader]');
    const body = root.querySelector('[data-sc-note-content]');
    const heading = root.querySelector('[data-sc-note-heading]');
    reader.hidden = false;
    heading.textContent = 'Loading note…';
    body.replaceChildren();
    reader.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    try {
      const response = await chrome.runtime.sendMessage({ type: 'API_FETCH', path: `/api/notes/${encodeURIComponent(noteId)}` });
      if (request !== openRequest) return;
      if (!isSuccessful(response)) throw new Error(responseError(response, 'Could not open this note.'));
      const note = response.data?.note;
      if (!note) throw new Error('The note is unavailable.');
      heading.textContent = note.title || 'Untitled note';
      const content = note.content_json ? documentText(note.content_json).trimEnd() : (note.plain_text || note.content_markdown || '');
      const editorTitle = root.querySelector(SELECTORS.editorTitle);
      const editorBody = root.querySelector(SELECTORS.editorBody);
      const save = root.querySelector(SELECTORS.editorSave);
      reader.dataset.noteId = noteId;
      reader.dataset.noteVersion = String(note.version || 1);
      if (editorTitle) editorTitle.value = note.title || 'Untitled note';
      if (editorBody) editorBody.value = content;
      if (save) save.disabled = false;
      body.replaceChildren();
      body.append(renderDocument(note.content_json || plainTextDocument(content)));
    } catch (error) {
      if (request !== openRequest) return;
      heading.textContent = 'Could not open note';
      body.textContent = error.message || 'Try opening the note again.';
    }
  }

  function insertLatex(root, display) {
    const field = root.querySelector(SELECTORS.editorBody);
    if (!field) return;
    const before = field.value.slice(0, field.selectionStart);
    const selected = field.value.slice(field.selectionStart, field.selectionEnd) || 'formula';
    const after = field.value.slice(field.selectionEnd);
    const insertion = display ? `\\[${selected}\\]` : `\\(${selected}\\)`;
    field.value = before + insertion + after;
    field.focus(); field.setSelectionRange(before.length + (display ? 2 : 2), before.length + insertion.length - 2);
  }

  async function saveOpenNote(root) {
    const reader = root.querySelector('[data-sc-note-reader]');
    const noteId = reader?.dataset.noteId; const expectedVersion = Number(reader?.dataset.noteVersion);
    const title = root.querySelector(SELECTORS.editorTitle)?.value.trim();
    const content = root.querySelector(SELECTORS.editorBody)?.value || '';
    const save = root.querySelector(SELECTORS.editorSave);
    if (!noteId || !Number.isInteger(expectedVersion) || expectedVersion < 1 || !title) { setStatus(root, 'Open a note and give it a title before saving.', 'error'); return; }
    save.disabled = true; save.textContent = 'Saving…';
    try {
      const response = await chrome.runtime.sendMessage({ type: 'UPDATE_NOTE', noteId, note: { expected_version: expectedVersion, client_mutation_id: crypto.randomUUID(), title, content_json: plainTextDocument(content) } });
      if (!isSuccessful(response)) throw new Error(responseError(response, 'Could not save this note.'));
      const note = response.data?.note;
      reader.dataset.noteVersion = String(note?.version || expectedVersion + 1);
      root.querySelector('[data-sc-note-heading]').textContent = note?.title || title;
      const body = root.querySelector('[data-sc-note-content]'); body.replaceChildren(); body.append(renderDocument(note?.content_json || plainTextDocument(content)));
      setStatus(root, 'Note saved.', 'success'); await loadNotes(root);
    } catch (error) { setStatus(root, error instanceof Error ? error.message : 'Could not save this note.', 'error'); }
    finally { save.disabled = false; save.textContent = 'Save changes'; }
  }

  function noteDateLabel(note) {
    const raw = note.updated_at || note.updatedAt || note.created_at || note.createdAt;
    if (typeof raw !== 'string') return '';
    const date = new Date(raw);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString();
  }

  function renderNotesList(root, notes) {
    const list = root.querySelector(SELECTORS.list);
    const listStatus = root.querySelector(SELECTORS.listStatus);
    if (!list) return;
    list.replaceChildren();

    if (notes.length === 0) {
      if (listStatus) {
        listStatus.textContent = 'No notes yet. Write your first note below.';
        listStatus.hidden = false;
      }
      return;
    }

    if (listStatus) listStatus.hidden = true;
    for (const note of notes) {
      const noteId = noteIdFromPayload(note);
      if (!noteId) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'sc-notes-list-item';
      button.dataset.noteId = noteId;

      const title = document.createElement('span');
      title.className = 'sc-notes-list-title';
      title.textContent = typeof note.title === 'string' && note.title.trim()
        ? note.title.trim()
        : 'Untitled note';

      const detail = document.createElement('span');
      detail.className = 'sc-notes-list-detail';
      detail.textContent = [
        typeof note.course_name === 'string' ? note.course_name : note.courseName,
        noteDateLabel(note),
      ].filter(Boolean).join(' · ') || 'Read note';

      button.append(title, detail);
      button.addEventListener('click', () => {
        void openNotes(root, noteId);
      });
      list.appendChild(button);
    }
  }

  const listStates = new WeakMap();
  async function loadNotes(root, append = false) {
    let state = listStates.get(root);
    if (!state) { state = { page: 0, notes: [], busy: false }; listStates.set(root, state); }
    if (state.busy) return;
    state.busy = true;
    const page = append ? state.page + 1 : 1;
    const more = root.querySelector('[data-sc-notes-more]');
    if (more) more.disabled = true;
    const listStatus = root.querySelector(SELECTORS.listStatus);
    if (listStatus) {
      listStatus.textContent = 'Loading notes…';
      listStatus.hidden = false;
    }
    try {
      const response = await chrome.runtime.sendMessage({ type: 'GET_NOTES_WORKSPACE', page });
      if (!isSuccessful(response)) {
        if (showUsageLimit(root, response)) {
          if (listStatus) listStatus.hidden = true;
        } else if (listStatus) {
          listStatus.textContent = responseError(response, 'Notes are unavailable. Try Refresh notes.');
        }
        return;
      }
      const incoming = notesFromPayload(response.data);
      state.notes = [...new Map([...(append ? state.notes : []), ...incoming].map(note => [note.id, note])).values()];
      state.page = page;
      renderNotesList(root, state.notes);
      if (more) more.hidden = typeof response.data?.count === 'number'
        ? page * 50 >= response.data.count : incoming.length < 50;
    } catch (error) {
      console.error('[ScholarCal notes] list failed', error);
      if (listStatus) {
        listStatus.textContent = error instanceof Error
          ? error.message
          : 'Notes are unavailable. Try Refresh notes.';
      }
    } finally {
      state.busy = false;
      if (more) more.disabled = false;
    }
  }

  function showSavedAction(root, noteId) {
    lastSavedNoteId = noteId;
    const actions = root.querySelector(SELECTORS.savedActions);
    const button = root.querySelector(SELECTORS.openSaved);
    if (!actions || !button) return;
    button.textContent = noteId ? 'Open saved note' : 'Open ScholarCal Notes';
    actions.hidden = false;
  }

  async function submitImport(root, event) {
    event.preventDefault();

    const title = root.querySelector(SELECTORS.title)?.value.trim() || '';
    const courseName = root.querySelector(SELECTORS.course)?.value.trim() || '';
    const notesMarkdown = root.querySelector(SELECTORS.notes)?.value.trim() || '';
    const transcriptText = root.querySelector(SELECTORS.transcript)?.value.trim() || '';
    const selectedProvider = root.querySelector(SELECTORS.source)?.value;
    const provider = ['scholarcal', 'bettercampus', 'generic'].includes(selectedProvider)
      ? selectedProvider
      : 'scholarcal';
    const confirmed = Boolean(root.querySelector(SELECTORS.confirmation)?.checked);
    const submit = root.querySelector(SELECTORS.submit);

    if (!title || (!notesMarkdown && !transcriptText) || !confirmed) {
      setStatus(
        root,
        'Add a title and some notes or transcript text, then confirm that you chose to import it.',
        'error',
      );
      return;
    }

    if (submit) {
      submit.disabled = true;
      submit.textContent = 'Saving…';
    }
    clearUsageLimit(root);
    setStatus(root, 'Saving your note to ScholarCal…');

    try {
      const dateValue = root.querySelector(SELECTORS.date)?.value || '';
      const save = saveMessage({
        provider,
        title,
        courseName,
        dateValue,
        notesMarkdown,
        transcriptText,
      });
      const response = await chrome.runtime.sendMessage(save.message);

      if (isSuccessful(response)) {
        clearUsageLimit(root);
        const deduplicated = Boolean(response.data?.deduplicated);
        const noteId = noteIdFromPayload(response.data);
        setStatus(
          root,
          deduplicated
            ? 'This note was already in ScholarCal, so no duplicate was created.'
            : provider === 'scholarcal'
              ? 'Saved. You can read the note and transcript in ScholarCal.'
              : 'Imported. You can read the note and timestamped transcript in ScholarCal.',
          'success',
        );
        showSavedAction(root, noteId);
        if (save.firstClass) pendingNativeMutationId = null;
        if (!deduplicated) {
          root.querySelector(SELECTORS.form)?.reset();
          await chrome.storage.local.remove(DRAFT_KEY);
        }
        await loadNotes(root);
      } else {
        if (showUsageLimit(root, response)) {
          setStatus(root, '');
        } else {
          setStatus(root, responseError(response, 'ScholarCal could not import this note.'), 'error');
        }
      }
    } catch (error) {
      console.error('[ScholarCal notes] import failed', error);
      setStatus(
        root,
        error instanceof Error
          ? error.message
          : 'Connection error. Check that you are signed in, then try again.',
        'error',
      );
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent = 'Save note';
      }
    }
  }

  async function openRecorder(root) {
    const nativeRecorderTab = document.querySelector('[data-tab="record"]');
    const nativeRecorderPanel = document.querySelector('#panel-record');
    if (nativeRecorderTab && nativeRecorderPanel) {
      nativeRecorderTab.click();
      setStatus(root, 'Lecture recorder ready in the Record tab.', 'success');
      return;
    }

    setStatus(root, 'Opening the ScholarCal lecture recorder…');
    const response = await chrome.runtime.sendMessage({
      type: 'OPEN_SCHOLARCAL_PAGE',
      path: '/meetings',
    });
    if (response?.error) setStatus(root, response.error, 'error');
  }

  function render() {
    return `
      <section class="sc-notes-workspace" aria-labelledby="sc-notes-heading">
        <header class="sc-notes-header">
          <div class="sc-notes-header-row">
            <div>
              <p class="sc-notes-eyebrow">Lecture workspace</p>
              <h2 id="sc-notes-heading">Notes and transcripts</h2>
            </div>
            <button type="button" class="sc-notes-secondary" data-sc-open-all-notes>Refresh notes</button>
          </div>
          <p>Read your notes and capture new ideas without leaving your browser.</p>
        </header>

        <article class="sc-notes-card">
          <div class="sc-notes-card-heading">
            <div>
              <h3>All notes</h3>
              <p>Scroll your library and open a note right here.</p>
            </div>
          </div>
          <p class="sc-notes-list-status" data-sc-notes-list-status>Loading notes…</p>
          <div class="sc-notes-library">
            <div class="sc-notes-list" data-sc-notes-list></div>
            <button type="button" class="sc-notes-secondary" data-sc-notes-more hidden>Load more notes</button>
          </div>
        </article>

        <article class="sc-notes-card sc-note-reader" data-sc-note-reader hidden>
          <div class="sc-notes-header-row"><h3 data-sc-note-heading></h3><button type="button" class="sc-notes-secondary" data-sc-note-close>Close note</button></div>
          <label class="sc-notes-field"><span>Title</span><input type="text" maxlength="300" data-sc-note-editor-title></label>
          <div class="sc-note-latex-toolbar"><span>Math</span><button type="button" class="sc-notes-secondary" data-sc-note-latex-inline>Inline LaTeX</button><button type="button" class="sc-notes-secondary" data-sc-note-latex-display>Display LaTeX</button></div>
          <label class="sc-notes-field"><span>Editable note</span><textarea rows="12" maxlength="500000" data-sc-note-editor-body></textarea></label>
          <button type="button" class="sc-notes-primary" data-sc-note-editor-save>Save changes</button>
          <details class="sc-note-preview"><summary>Preview</summary><div class="sc-note-content" data-sc-note-content></div></details>
        </article>

        <article class="sc-notes-card">
          <div class="sc-notes-card-heading">
            <div>
              <h3>Write or import a note</h3>
              <p>ScholarCal does not read another extension's storage or page content.</p>
            </div>
          </div>

          <form class="sc-notes-form" data-sc-notes-import-form>
            <div class="sc-notes-field-row">
              <label class="sc-notes-field">
                <span>Source</span>
                <select data-sc-notes-source>
                  <option value="scholarcal">New ScholarCal note</option>
                  <option value="generic">Pasted text or another notes app</option>
                  <option value="bettercampus">BetterCampus export or paste</option>
                </select>
              </label>
              <label class="sc-notes-field">
                <span>Lecture date</span>
                <input type="date" data-sc-notes-date>
              </label>
            </div>

            <label class="sc-notes-field">
              <span>Title</span>
              <input type="text" maxlength="300" placeholder="Lecture 4: Cell division" required data-sc-notes-title>
            </label>

            <label class="sc-notes-field">
              <span>Course <small>optional</small></span>
              <input type="text" maxlength="200" placeholder="Biology 101" data-sc-notes-course>
            </label>

            <label class="sc-notes-field">
              <span>Notes</span>
              <textarea rows="7" maxlength="500000" placeholder="Paste the note you want to keep in ScholarCal…" data-sc-notes-body></textarea>
            </label>

            <details class="sc-notes-transcript-details">
              <summary>Add a transcript</summary>
              <label class="sc-notes-field">
                <span>Timestamped transcript <small>optional</small></span>
                <textarea rows="7" maxlength="2000000" placeholder="[00:15] Welcome to class…&#10;[01:02:03] Final questions…" data-sc-notes-transcript></textarea>
              </label>
              <p>MM:SS and HH:MM:SS timestamps are both preserved.</p>
            </details>

            <label class="sc-notes-confirmation">
              <input type="checkbox" data-sc-notes-confirmation>
              <span>I chose this content and want to save it in my ScholarCal account.</span>
            </label>

            <button type="submit" class="sc-notes-primary" data-sc-notes-submit>Save note</button>
            <div class="sc-notes-saved-actions" hidden data-sc-notes-saved-actions>
              <button type="button" class="sc-notes-secondary" data-sc-open-saved-note>Open saved note</button>
            </div>
          </form>
        </article>

        <div data-sc-notes-upgrade aria-live="polite"></div>

        <article class="sc-notes-card sc-notes-recorder-card">
          <div>
            <h3>Record a new lecture</h3>
            <p>Use ScholarCal's recorder for live transcription and generated study notes.</p>
          </div>
          <button type="button" class="sc-notes-secondary" data-sc-open-recorder>Open recorder</button>
        </article>

        <p class="sc-notes-status" role="status" aria-live="polite" hidden data-sc-notes-status></p>
      </section>
    `;
  }

  function mount(container) {
    if (!(container instanceof Element)) {
      throw new TypeError('ScholarCalNotesWorkspace.mount requires a container element');
    }
    if (container.dataset.scNotesMounted === 'true') return;

    container.dataset.scNotesMounted = 'true';
    container.innerHTML = render();
    const root = container.querySelector('.sc-notes-workspace');
    const form = root.querySelector(SELECTORS.form);
    form?.addEventListener('submit', (event) => {
      void submitImport(root, event);
    });
    form?.addEventListener('input', () => queueDraftSave(root));
    root.querySelector('[data-sc-notes-more]').addEventListener('click', () => void loadNotes(root, true));
    root.querySelector('[data-sc-note-close]').addEventListener('click', () => {
      openRequest += 1;
      root.querySelector('[data-sc-note-reader]').hidden = true;
    });
    root.querySelector('[data-sc-note-latex-inline]').addEventListener('click', () => insertLatex(root, false));
    root.querySelector('[data-sc-note-latex-display]').addEventListener('click', () => insertLatex(root, true));
    root.querySelector(SELECTORS.editorSave).addEventListener('click', () => { void saveOpenNote(root); });
    void restoreDraft(root);
    void loadNotes(root);
    root.querySelector(SELECTORS.openAll)?.addEventListener('click', () => {
      void openNotes(root);
    });
    root.querySelector(SELECTORS.openSaved)?.addEventListener('click', () => {
      void openNotes(root, lastSavedNoteId);
    });
    root.querySelector(SELECTORS.recorder)?.addEventListener('click', () => {
      void openRecorder(root);
    });
  }

  globalScope.ScholarCalNotesWorkspace = Object.freeze({
    mount,
    reload: loadNotes,
  });
  globalScope.ScholarCalNotesWorkspaceTestUtils = Object.freeze({
    renderDocument,
    noteIdFromPayload,
    notePath,
    notesFromPayload,
    plainTextDocument,
    documentText,
    responseError,
    saveMessage,
    showUsageLimit,
  });
})(globalThis);
