import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Mathematics from '@tiptap/extension-mathematics'
import Highlight from '@tiptap/extension-highlight'
import Placeholder from '@tiptap/extension-placeholder'
import Subscript from '@tiptap/extension-subscript'
import Superscript from '@tiptap/extension-superscript'
import { TableKit } from '@tiptap/extension-table'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import TextAlign from '@tiptap/extension-text-align'
import 'katex/dist/katex.min.css'
import 'mathlive/fonts.css'
import {
  ArrowLeft,
  Bold,
  Braces,
  Check,
  CheckSquare,
  ChevronRight,
  Cloud,
  CloudOff,
  Code2,
  Columns3,
  Heading1,
  Heading2,
  Highlighter,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Layers,
  LoaderCircle,
  Minus,
  NotebookPen,
  PanelTop,
  Pin,
  ArrowDown,
  Plus,
  Quote,
  Redo2,
  Rows3,
  Search,
  Sigma,
  Square,
  Strikethrough,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Table2,
  Trash2,
  TriangleAlert,
  Undo2,
  X,
} from 'lucide-react'
import { useMobileAuth } from '../AuthContext'
import { OfflineBanner } from '../components/OfflineBanner'
import { useLongPress } from '../hooks/useLongPress'
import { usePullToRefresh } from '../hooks/usePullToRefresh'
import { pullProgress } from '../lib/pullToRefresh'
import { StudyDeck } from '../components/StudyDeck'
import { STUDY_TARGET } from '../lib/deepLinks'
import { PlanLimitNotice } from '../components/PlanLimitNotice'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { ApiError, apiJson, patchJson, postJson } from '../lib/api'
import { readCache, scopedCacheKey, writeCache } from '../lib/cache'
import {
  EQUATION_PALETTE,
  equationTemplateForRawLatex,
  type EquationPaletteCategoryId,
  type EquationPaletteItem,
} from '../lib/equationPalette'
import { dismissKeyboard, isNative } from '../lib/native'
import { inferDraftCurrentRevision } from '../lib/noteDraftRecovery'
import type { Note, NoteDocument, NoteSummary } from '../types'
import { parseUsageLimitPayload, type UsageLimitPayload } from '../../../lib/billing/usageLimit'
import {
  TiptapTableSurface,
  resolveNoteTableCommands,
  type NoteTableCommandId,
} from '../../../src/components/notes/noteTableCommands'

const EMPTY_DOCUMENT: NoteDocument = { type: 'doc', content: [{ type: 'paragraph' }] }
const NOTES_PAGE_SIZE = 100

type SaveState = 'saved' | 'unsaved' | 'saving' | 'offline' | 'conflict' | 'error' | 'recovered'
type EquationMode = 'inline' | 'block'
type EquationTarget = { mode: EquationMode; latex: string; pos?: number }
type NotesListResponse = { notes: NoteSummary[]; count: number | null; page: number; limit: number }

interface DraftSnapshot {
  noteId: string
  expectedVersion: number
  currentRevision: number
  title: string
  courseName: string
  tags: string[]
  content: NoteDocument
  savedAt: string
  pendingSave?: PendingSave
}

interface EditableSnapshot {
  title: string
  courseName: string
  tags: string[]
  content: NoteDocument
}

interface PendingSave {
  mutationId: string
  expectedVersion: number
  revision: number
  snapshot: EditableSnapshot
}

type MathFieldElement = HTMLElement & {
  value: string
  mathVirtualKeyboardPolicy: 'auto' | 'manual' | 'sandboxed'
  smartFence: boolean
  focus: () => void
  insert: (latex: string, options?: {
    insertionMode?: 'replaceSelection' | 'replaceAll' | 'insertBefore' | 'insertAfter'
    selectionMode?: 'placeholder' | 'after' | 'before' | 'item'
    focus?: boolean
    feedback?: boolean
    scrollIntoView?: boolean
  }) => boolean
  executeCommand: (command: [string, ...unknown[]]) => boolean
}

function noteDraftKey(userId: string, noteId: string) {
  return `scholarcal.mobile.note-draft.${userId}.${noteId}`
}

function noteCacheKey(userId: string, noteId: string) {
  return `scholarcal.mobile.note.${userId}.${noteId}`
}

function readStoredNote(userId: string, noteId: string): Note | null {
  try {
    const value = JSON.parse(localStorage.getItem(noteCacheKey(userId, noteId)) ?? 'null') as Note | null
    return value?.id === noteId && value.content_json?.type === 'doc' ? value : null
  } catch {
    return null
  }
}

function storeNote(userId: string, note: Note): boolean {
  try {
    localStorage.setItem(noteCacheKey(userId, note.id), JSON.stringify(note))
    return true
  } catch {
    return false
  }
}

function readDraft(userId: string, note: Note): DraftSnapshot | null {
  try {
    const value = JSON.parse(localStorage.getItem(noteDraftKey(userId, note.id)) ?? 'null') as DraftSnapshot | null
    if (!value || value.noteId !== note.id || value.content?.type !== 'doc' || !Array.isArray(value.tags)) return null
    if (value.currentRevision !== undefined && (!Number.isInteger(value.currentRevision) || value.currentRevision < 1)) return null
    if (value.pendingSave && (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.pendingSave.mutationId)
      || !Number.isInteger(value.pendingSave.expectedVersion)
      || value.pendingSave.expectedVersion < 1
      || !Number.isInteger(value.pendingSave.revision)
      || value.pendingSave.revision < 1
      || value.pendingSave.snapshot?.content?.type !== 'doc'
      || !Array.isArray(value.pendingSave.snapshot?.tags)
    )) return null
    // A draft exists only while a server save is unconfirmed. A timestamp
    // cannot safely decide that another device's edit supersedes offline work.
    return { ...value, currentRevision: inferDraftCurrentRevision(value) }
  } catch {
    return null
  }
}

function writeDraft(userId: string, noteId: string, expectedVersion: number, currentRevision: number, value: EditableSnapshot, pendingSave?: PendingSave | null): boolean {
  try {
    const draft: DraftSnapshot = { noteId, expectedVersion, currentRevision, ...value, savedAt: new Date().toISOString(), ...(pendingSave ? { pendingSave } : {}) }
    localStorage.setItem(noteDraftKey(userId, noteId), JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

function clearDraft(userId: string, noteId: string) {
  try { localStorage.removeItem(noteDraftKey(userId, noteId)) } catch { /* No-op. */ }
}

function excerpt(note: NoteSummary) {
  return note.excerpt?.trim() || note.plain_text?.trim() || 'No text yet'
}

/**
 * Its own component because `useLongPress` is a hook, and a hook cannot be
 * called once per row inside a `.map()` in the parent.
 */
function NoteCard({ note, selectMode, selected, loading, onOpen, onToggleSelect, onLongPress }: {
  note: NoteSummary
  selectMode: boolean
  selected: boolean
  loading: boolean
  onOpen: () => void
  onToggleSelect: () => void
  onLongPress: () => void
}) {
  const longPress = useLongPress(onLongPress, selectMode)
  return (
    <button
      type="button"
      className={`note-card ${selected ? 'row-selected' : ''}`}
      onClick={() => selectMode ? onToggleSelect() : onOpen()}
      {...longPress}
    >
      <div className="note-card-icon">
        {selectMode ? (selected ? <CheckSquare /> : <Square />) : note.is_pinned ? <Pin /> : <NotebookPen />}
      </div>
      <div className="note-card-main">
        <div><strong>{note.title || 'Untitled note'}</strong>{note.course_name ? <span>{note.course_name}</span> : null}</div>
        <p>{excerpt(note)}</p>
        <small>{new Date(note.updated_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{note.tags?.length ? ` · ${note.tags.slice(0, 2).join(' · ')}` : ''}</small>
      </div>
      {!selectMode && loading ? <LoaderCircle className="spin" /> : !selectMode ? <ChevronRight /> : null}
    </button>
  )
}

function noteDocumentPlainText(document: NoteDocument): string {
  const chunks: string[] = []
  const visit = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return
    const node = value as Record<string, unknown>
    if (typeof node.text === 'string') chunks.push(node.text)
    if ((node.type === 'inlineMath' || node.type === 'blockMath') && node.attrs && typeof node.attrs === 'object') {
      const latex = (node.attrs as Record<string, unknown>).latex
      if (typeof latex === 'string') chunks.push(latex)
    }
    if (Array.isArray(node.content)) node.content.forEach(visit)
    if (['paragraph', 'heading', 'listItem', 'taskItem', 'blockMath', 'tableRow'].includes(String(node.type))) chunks.push('\n')
  }
  visit(document)
  return chunks.join(' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

async function copyRecoveryText(snapshot: EditableSnapshot): Promise<boolean> {
  const text = [
    snapshot.title.trim() || 'Untitled note',
    snapshot.courseName.trim() ? `Course: ${snapshot.courseName.trim()}` : '',
    snapshot.tags.length ? `Tags: ${snapshot.tags.join(', ')}` : '',
    noteDocumentPlainText(snapshot.content),
  ].filter(Boolean).join('\n\n')
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    const copied = document.execCommand('copy')
    textarea.remove()
    return copied
  } catch {
    return false
  }
}

function normalizeTags(value: string) {
  return [...new Set(value.split(',').map((tag) => tag.trim().slice(0, 64)).filter(Boolean))].slice(0, 50)
}

function isCanonicalNoteUri(value: string) {
  if (!value || value.length > 2_048 || /[\u0000-\u001f\u007f]/.test(value)) return false
  if (value.startsWith('/') || value.startsWith('#') || value.startsWith('?')) return true
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:'
  } catch {
    return false
  }
}

function EquationEditor({ target, onClose, onSubmit }: {
  target: EquationTarget
  onClose: () => void
  onSubmit: (latex: string, mode: EquationMode) => void
}) {
  const [latex, setLatex] = useState(target.latex)
  const [mode, setMode] = useState<EquationMode>(target.mode)
  const [activeCategory, setActiveCategory] = useState<EquationPaletteCategoryId>('basic')
  const [lastInsertion, setLastInsertion] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const hostRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<MathFieldElement | null>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    let disposed = false
    let field: MathFieldElement | null = null
    const onInput = () => { if (field) setLatex(field.value) }
    void import('mathlive').then(({ MathfieldElement }) => {
      if (disposed || !hostRef.current) return
      MathfieldElement.fontsDirectory = null
      MathfieldElement.soundsDirectory = null
      field = document.createElement('math-field') as MathFieldElement
      field.className = 'visual-equation-field'
      field.value = target.latex
      field.mathVirtualKeyboardPolicy = 'auto'
      field.smartFence = true
      field.setAttribute('aria-label', 'Visual math equation editor')
      field.addEventListener('input', onInput)
      hostRef.current.replaceChildren(field)
      fieldRef.current = field
      setLoading(false)
      window.setTimeout(() => field?.focus(), 80)
    }).catch(() => { if (!disposed) { setLoading(false); setLoadError(true) } })
    return () => {
      disposed = true
      field?.removeEventListener('input', onInput)
      fieldRef.current = null
      // Only close() used to hide it, so a sheet dismissed any other way left
      // MathLive's keyboard host — and its fixed-width keycap rows — in the
      // document body for the rest of the session.
      const keyboardWindow = window as Window & { mathVirtualKeyboard?: { hide: () => void } }
      keyboardWindow.mathVirtualKeyboard?.hide()
    }
  }, [target.latex])

  const updateLatex = (value: string) => {
    setLatex(value)
    if (fieldRef.current) fieldRef.current.value = value
  }
  const insertTemplate = (item: EquationPaletteItem) => {
    const field = fieldRef.current
    if (field) {
      field.focus()
      field.insert(item.latex, {
        insertionMode: 'replaceSelection',
        selectionMode: 'placeholder',
        focus: true,
        feedback: true,
        scrollIntoView: true,
      })
      setLatex(field.value)
    } else {
      const template = equationTemplateForRawLatex(item.latex)
      updateLatex(latex.trim() ? `${latex} ${template}` : template)
      window.setTimeout(() => fieldRef.current?.focus(), 0)
    }
    setLastInsertion(`Inserted ${item.label}`)
  }
  const selectedCategory = EQUATION_PALETTE.find((category) => category.id === activeCategory) ?? EQUATION_PALETTE[0]

  const moveCategoryFocus = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % EQUATION_PALETTE.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + EQUATION_PALETTE.length) % EQUATION_PALETTE.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = EQUATION_PALETTE.length - 1
    if (nextIndex === null) return
    event.preventDefault()
    const nextCategory = EQUATION_PALETTE[nextIndex]
    setActiveCategory(nextCategory.id)
    window.setTimeout(() => document.getElementById(`equation-tab-${nextCategory.id}`)?.focus(), 0)
  }

  const close = useCallback(() => {
    const keyboardWindow = window as Window & { mathVirtualKeyboard?: { hide: () => void } }
    keyboardWindow.mathVirtualKeyboard?.hide()
    // The LaTeX textarea may still hold focus. Release the native keyboard
    // before this sheet unmounts — see dismissKeyboard in lib/native.
    void dismissKeyboard().finally(() => onCloseRef.current())
  }, [])

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { close(); return }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), textarea, math-field, [tabindex]:not([tabindex="-1"])')]
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previousFocus?.focus()
    }
  }, [close])

  return <div className="modal-backdrop equation-backdrop" onClick={(event) => { if (event.target === event.currentTarget) close() }}>
    <section ref={dialogRef} className="sheet equation-sheet" role="dialog" aria-modal="true" aria-labelledby="equation-title" aria-describedby="equation-help">
      <div className="sheet-handle" />
      <div className="section-heading"><div><p className="eyebrow">MATH EQUATION EDITOR</p><h2 id="equation-title">{target.pos === undefined ? 'Insert equation' : 'Edit equation'}</h2></div><button className="icon-button" aria-label="Close equation editor" onClick={close}><X /></button></div>
      <div className="equation-mode" aria-label="Equation layout">
        <button className={mode === 'inline' ? 'active' : ''} disabled={target.pos !== undefined} onClick={() => setMode('inline')}>Inline</button>
        <button className={mode === 'block' ? 'active' : ''} disabled={target.pos !== undefined} onClick={() => setMode('block')}>Display</button>
      </div>
      <div className="equation-palette">
        <div className="equation-category-tabs" role="tablist" aria-label="Equation symbol categories">
          {EQUATION_PALETTE.map((category, index) => <button
            type="button"
            role="tab"
            id={`equation-tab-${category.id}`}
            key={category.id}
            aria-selected={category.id === activeCategory}
            aria-controls={`equation-panel-${category.id}`}
            tabIndex={category.id === activeCategory ? 0 : -1}
            className={category.id === activeCategory ? 'active' : ''}
            onClick={() => setActiveCategory(category.id)}
            onKeyDown={(event) => moveCategoryFocus(event, index)}
          >{category.label}</button>)}
        </div>
        <div className="equation-symbol-panel" role="tabpanel" id={`equation-panel-${selectedCategory.id}`} aria-labelledby={`equation-tab-${selectedCategory.id}`}>
          <div className="equation-symbol-grid">
            {selectedCategory.items.map((item) => <button
              type="button"
              key={item.id}
              aria-label={`Insert ${item.label}`}
              title={item.label}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => insertTemplate(item)}
            ><span aria-hidden="true">{item.preview}</span><small>{item.label}</small></button>)}
          </div>
        </div>
        <span className="sr-only" role="status" aria-live="polite">{lastInsertion}</span>
      </div>
      <div className="equation-preview-host">
        {loading ? <span><LoaderCircle className="spin" /> Loading math editor…</span> : null}
        {loadError ? <span>Visual input is unavailable; LaTeX input still works.</span> : null}
        <div className="equation-field-mount" ref={hostRef} />
      </div>
      <label className="latex-source">LaTeX source<textarea rows={3} spellCheck={false} value={latex} placeholder={String.raw`e^{i\pi}+1=0`} onChange={(event) => updateLatex(event.target.value)} /></label>
      <p className="equation-help" id="equation-help">Choose a category and symbol, use the visual keyboard, or edit LaTeX directly. Tap an equation in the note later to edit it.</p>
      <div className="sheet-actions"><button className="button secondary grow" onClick={close}>Cancel</button><button className="button primary grow" disabled={!latex.trim()} onClick={() => onSubmit(latex.trim(), mode)}>{target.pos === undefined ? 'Insert' : 'Update'}</button></div>
    </section>
  </div>
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state === 'saving') return <span className="note-save-state"><LoaderCircle className="spin" /> Saving</span>
  if (state === 'offline') return <span className="note-save-state offline"><CloudOff /> On device</span>
  if (state === 'conflict') return <span className="note-save-state warning"><TriangleAlert /> Review</span>
  if (state === 'error') return <span className="note-save-state warning"><TriangleAlert /> Not synced</span>
  if (state === 'recovered') return <span className="note-save-state recovered"><Cloud /> Recovered</span>
  if (state === 'unsaved') return <span className="note-save-state"><Cloud /> Unsaved</span>
  return <span className="note-save-state"><Check /> Saved</span>
}

/** A rows/columns glyph with the sign of what the button does in its corner. */
function CountIcon({ axis, sign }: { axis: 'row' | 'column'; sign: 'add' | 'remove' }) {
  const Axis = axis === 'row' ? Rows3 : Columns3
  const Sign = sign === 'add' ? Plus : Minus
  return <span className="note-table-icon"><Axis /><Sign className="note-table-icon-sign" /></span>
}

const TABLE_COMMAND_ICONS: Record<NoteTableCommandId, React.ReactNode> = {
  addRowAfter: <CountIcon axis="row" sign="add" />,
  deleteRow: <CountIcon axis="row" sign="remove" />,
  addColumnAfter: <CountIcon axis="column" sign="add" />,
  deleteColumn: <CountIcon axis="column" sign="remove" />,
  toggleHeaderRow: <PanelTop />,
  deleteTable: <Trash2 />,
}

function EditorToolbar({ editor, openEquation, disabled = false }: {
  editor: NonNullable<ReturnType<typeof useEditor>>
  openEquation: (mode: EquationMode) => void
  disabled?: boolean
}) {
  const tool = (label: string, active: boolean, action: () => void, icon: React.ReactNode, unavailable = false) => <button type="button" aria-label={label} aria-pressed={active} title={label} disabled={disabled || unavailable} className={active ? 'active' : ''} onMouseDown={(event) => event.preventDefault()} onClick={action}>{icon}</button>
  // Shares the web toolbar's rules, so a table behaves the same on both.
  const tableCommands = resolveNoteTableCommands(new TiptapTableSurface(editor))
  return <div className="note-toolbar" role="toolbar" aria-label="Note formatting">
    {tool('Bold', editor.isActive('bold'), () => editor.chain().focus().toggleBold().run(), <Bold />)}
    {tool('Italic', editor.isActive('italic'), () => editor.chain().focus().toggleItalic().run(), <Italic />)}
    {tool('Strikethrough', editor.isActive('strike'), () => editor.chain().focus().toggleStrike().run(), <Strikethrough />)}
    {tool('Highlight', editor.isActive('highlight'), () => editor.chain().focus().toggleHighlight({ color: '#fde68a' }).run(), <Highlighter />)}
    {tool('Superscript', editor.isActive('superscript'), () => editor.chain().focus().toggleSuperscript().run(), <SuperscriptIcon />)}
    {tool('Subscript', editor.isActive('subscript'), () => editor.chain().focus().toggleSubscript().run(), <SubscriptIcon />)}
    <span className="toolbar-divider" />
    {tool('Heading 1', editor.isActive('heading', { level: 1 }), () => editor.chain().focus().toggleHeading({ level: 1 }).run(), <Heading1 />)}
    {tool('Heading 2', editor.isActive('heading', { level: 2 }), () => editor.chain().focus().toggleHeading({ level: 2 }).run(), <Heading2 />)}
    {tool('Bulleted list', editor.isActive('bulletList'), () => editor.chain().focus().toggleBulletList().run(), <List />)}
    {tool('Numbered list', editor.isActive('orderedList'), () => editor.chain().focus().toggleOrderedList().run(), <ListOrdered />)}
    {tool('Checklist', editor.isActive('taskList'), () => editor.chain().focus().toggleTaskList().run(), <ListChecks />)}
    {tool('Quote', editor.isActive('blockquote'), () => editor.chain().focus().toggleBlockquote().run(), <Quote />)}
    {tool('Code block', editor.isActive('codeBlock'), () => editor.chain().focus().toggleCodeBlock().run(), <Code2 />)}
    {tool('Insert table', editor.isActive('table'), () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), <Table2 />)}
    {tableCommands.length > 0 && <span className="toolbar-divider" />}
    {tableCommands.map((command) => (
      <span key={command.id} className={command.destructive ? 'note-table-tool destructive' : 'note-table-tool'}>
        {tool(command.label, false, command.run, TABLE_COMMAND_ICONS[command.id], !command.enabled)}
      </span>
    ))}
    <span className="toolbar-divider" />
    {tool('Inline equation', false, () => openEquation('inline'), <Sigma />)}
    {tool('Display equation', false, () => openEquation('block'), <Braces />)}
    <span className="toolbar-divider" />
    {tool('Undo', false, () => editor.chain().focus().undo().run(), <Undo2 />)}
    {tool('Redo', false, () => editor.chain().focus().redo().run(), <Redo2 />)}
  </div>
}

function NoteEditor({ note, userId, online, onBack, onSaved, onReplace }: {
  note: Note
  userId: string
  online: boolean
  onBack: () => void
  onSaved: (note: Note) => void
  onReplace: (note: Note) => void
}) {
  const recovered = useMemo(() => readDraft(userId, note), [note, userId])
  const initial: EditableSnapshot = useMemo(() => ({
    title: recovered?.title ?? note.title ?? '',
    courseName: recovered?.courseName ?? note.course_name ?? '',
    tags: recovered?.tags ?? note.tags ?? [],
    content: recovered?.content ?? note.content_json ?? EMPTY_DOCUMENT,
  }), [note, recovered])
  const [title, setTitle] = useState(initial.title)
  const [courseName, setCourseName] = useState(initial.courseName)
  const [tagText, setTagText] = useState(initial.tags.join(', '))
  const [saveState, setSaveState] = useState<SaveState>(recovered ? 'recovered' : 'saved')
  const [equation, setEquation] = useState<EquationTarget | null>(null)
  const [message, setMessage] = useState<string | null>(recovered ? 'Recovered unsaved changes from this device.' : null)
  const [draftStored, setDraftStored] = useState(Boolean(recovered))
  const [resolving, setResolving] = useState(false)
  const snapshotRef = useRef<EditableSnapshot>(initial)
  const versionRef = useRef(recovered?.expectedVersion ?? note.version)
  const revisionRef = useRef(recovered?.currentRevision ?? 0)
  const savedRevisionRef = useRef(0)
  const savingRef = useRef(false)
  const conflictRef = useRef(false)
  const pendingSaveRef = useRef<PendingSave | null>(recovered?.pendingSave ?? null)
  const storedRevisionRef = useRef(recovered?.currentRevision ?? 0)
  const retryCountRef = useRef(0)
  const localTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flushRef = useRef<() => Promise<void>>(async () => undefined)
  const equationOpenRef = useRef<(target: EquationTarget) => void>(() => undefined)

  const persistDraft = useCallback(() => {
    const stored = writeDraft(userId, note.id, versionRef.current, revisionRef.current, snapshotRef.current, pendingSaveRef.current)
    if (!stored) {
      setDraftStored(false)
      setSaveState('error')
      setMessage('This device could not store a recovery copy. Keep ScholarCal open while it retries the server save.')
    } else {
      storedRevisionRef.current = revisionRef.current
      setDraftStored(true)
      if (!navigator.onLine) setSaveState('offline')
    }
    return stored
  }, [note.id, userId])

  const queueSave = useCallback((delay = 850) => {
    revisionRef.current += 1
    setDraftStored(false)
    setSaveState('unsaved')
    if (localTimerRef.current) clearTimeout(localTimerRef.current)
    localTimerRef.current = setTimeout(persistDraft, 180)
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => void flushRef.current(), delay)
  }, [persistDraft])

  const extensions = useMemo(() => [
    StarterKit.configure({
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        isAllowedUri: (url) => isCanonicalNoteUri(url),
      },
    }),
    Placeholder.configure({ placeholder: 'Start writing… Use the Σ button for math.' }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit,
    Highlight.configure({ multicolor: true }),
    Superscript,
    Subscript,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Mathematics.configure({
      inlineOptions: { onClick: (node, pos) => equationOpenRef.current({ mode: 'inline', latex: String(node.attrs.latex ?? ''), pos }) },
      blockOptions: { onClick: (node, pos) => equationOpenRef.current({ mode: 'block', latex: String(node.attrs.latex ?? ''), pos }) },
      katexOptions: { throwOnError: false, trust: false, strict: 'warn', maxSize: 12, maxExpand: 200 },
    }),
  ], [])

  const editor = useEditor({
    extensions,
    content: initial.content,
    immediatelyRender: false,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { class: 'note-prosemirror', 'aria-label': 'Note content' } },
    onUpdate: ({ editor: nextEditor }) => {
      snapshotRef.current = { ...snapshotRef.current, content: nextEditor.getJSON() as NoteDocument }
      queueSave()
    },
  })

  useEffect(() => {
    editor?.setEditable(!resolving)
  }, [editor, resolving])

  equationOpenRef.current = setEquation

  flushRef.current = async () => {
    if (savingRef.current || conflictRef.current || revisionRef.current <= savedRevisionRef.current) return
    const pending = pendingSaveRef.current ?? {
      mutationId: crypto.randomUUID(),
      expectedVersion: versionRef.current,
      revision: revisionRef.current,
      snapshot: snapshotRef.current,
    }
    pendingSaveRef.current = pending
    const locallyStored = persistDraft()
    if (!navigator.onLine) {
      if (locallyStored) setSaveState('offline')
      return
    }
    savingRef.current = true
    setSaveState('saving')
    setMessage(null)
    try {
      const result = await patchJson<{ note: Note }>(`/api/notes/${encodeURIComponent(note.id)}`, {
        expected_version: pending.expectedVersion,
        client_mutation_id: pending.mutationId,
        title: pending.snapshot.title.trim() || 'Untitled note',
        course_name: pending.snapshot.courseName.trim() || null,
        tags: pending.snapshot.tags,
        content_json: pending.snapshot.content,
      })
      versionRef.current = result.note.version
      savedRevisionRef.current = pending.revision
      pendingSaveRef.current = null
      retryCountRef.current = 0
      storeNote(userId, result.note)
      onSaved(result.note)
      if (revisionRef.current === pending.revision) {
        clearDraft(userId, note.id)
        storedRevisionRef.current = revisionRef.current
        setDraftStored(true)
        setSaveState('saved')
      } else {
        setSaveState('unsaved')
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
        saveTimerRef.current = setTimeout(() => void flushRef.current(), 250)
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        conflictRef.current = true
        const exactDraftStored = storedRevisionRef.current === revisionRef.current
        setDraftStored(exactDraftStored)
        setSaveState('conflict')
        setMessage(exactDraftStored
          ? 'This note changed on another device. Your version is stored on this device while you choose what to keep.'
          : 'This note changed elsewhere, and this device could not store the latest recovery copy. Keep ScholarCal open, copy the recovery text, or keep your version now.')
      } else {
        setSaveState(navigator.onLine ? 'error' : 'offline')
        setMessage(cause instanceof Error ? cause.message : 'Unable to sync this note.')
        const retryable = !(cause instanceof ApiError) || cause.status === 429 || cause.status >= 500
        if (navigator.onLine && retryable) {
          retryCountRef.current += 1
          const delay = Math.min(30_000, 1_500 * (2 ** Math.min(retryCountRef.current, 4)))
          if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
          saveTimerRef.current = setTimeout(() => void flushRef.current(), delay)
        } else if (!retryable) {
          pendingSaveRef.current = null
          persistDraft()
        }
      }
    } finally {
      savingRef.current = false
    }
  }

  useEffect(() => {
    if (!online || conflictRef.current || revisionRef.current <= savedRevisionRef.current) return
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(() => void flushRef.current(), 100)
  }, [online])

  useEffect(() => () => {
    if (localTimerRef.current) clearTimeout(localTimerRef.current)
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    if (revisionRef.current > savedRevisionRef.current) {
      writeDraft(userId, note.id, versionRef.current, revisionRef.current, snapshotRef.current, pendingSaveRef.current)
    }
  }, [note.id, userId])

  useEffect(() => {
    const flushRecoveryCopy = () => {
      if (revisionRef.current > savedRevisionRef.current) {
        writeDraft(userId, note.id, versionRef.current, revisionRef.current, snapshotRef.current, pendingSaveRef.current)
      }
    }
    const onVisibilityChange = () => { if (document.visibilityState === 'hidden') flushRecoveryCopy() }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flushRecoveryCopy)

    let disposed = false
    let removeNativeListener: (() => void) | undefined
    if (isNative) {
      void import('@capacitor/app').then(async ({ App }) => {
        const listener = await App.addListener('appStateChange', ({ isActive }) => {
          if (!isActive) flushRecoveryCopy()
        })
        if (disposed) void listener.remove()
        else removeNativeListener = () => { void listener.remove() }
      })
    }
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', flushRecoveryCopy)
      removeNativeListener?.()
    }
  }, [note.id, userId])

  const updateTitle = (value: string) => {
    setTitle(value); snapshotRef.current = { ...snapshotRef.current, title: value }; queueSave()
  }
  const updateCourse = (value: string) => {
    setCourseName(value); snapshotRef.current = { ...snapshotRef.current, courseName: value }; queueSave()
  }
  const updateTags = (value: string) => {
    setTagText(value); snapshotRef.current = { ...snapshotRef.current, tags: normalizeTags(value) }; queueSave()
  }
  const submitEquation = (latex: string, mode: EquationMode) => {
    if (!editor || !equation) return
    const chain = editor.chain().focus()
    if (equation.pos !== undefined) {
      if (equation.mode === 'inline') chain.updateInlineMath({ latex, pos: equation.pos }).run()
      else chain.updateBlockMath({ latex, pos: equation.pos }).run()
    } else if (mode === 'inline') chain.insertInlineMath({ latex }).run()
    else chain.insertBlockMath({ latex }).run()
    setEquation(null)
  }
  const keepMine = async () => {
    if (resolving) return
    setResolving(true)
    setEquation(null)
    editor?.setEditable(false)
    try {
      const latest = await apiJson<{ note: Note }>(`/api/notes/${encodeURIComponent(note.id)}`)
      versionRef.current = latest.note.version
      conflictRef.current = false
      pendingSaveRef.current = null
      setSaveState('unsaved')
      setMessage('Saving your version over the newer server copy…')
      await flushRef.current()
    } catch (cause) {
      conflictRef.current = true
      setSaveState('conflict')
      setMessage(cause instanceof Error ? `The conflict is still unresolved: ${cause.message}` : 'The conflict is still unresolved. Try again when you are online.')
    } finally {
      setResolving(false)
      editor?.setEditable(true)
    }
  }
  const useServer = async () => {
    if (resolving) return
    if (!draftStored) {
      setMessage('Copy the recovery text or store a recovery copy before replacing it with the server version.')
      return
    }
    const startingRevision = revisionRef.current
    setResolving(true)
    setEquation(null)
    editor?.setEditable(false)
    try {
      const latest = await apiJson<{ note: Note }>(`/api/notes/${encodeURIComponent(note.id)}`)
      if (revisionRef.current !== startingRevision || storedRevisionRef.current !== revisionRef.current) {
        persistDraft()
        conflictRef.current = true
        setSaveState('conflict')
        setMessage('The note changed while ScholarCal was loading the server copy, so nothing was replaced. Review the latest local version and try again.')
        return
      }
      if (localTimerRef.current) clearTimeout(localTimerRef.current)
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
      versionRef.current = latest.note.version
      conflictRef.current = false
      pendingSaveRef.current = null
      savedRevisionRef.current = revisionRef.current
      snapshotRef.current = { title: latest.note.title, courseName: latest.note.course_name ?? '', tags: latest.note.tags ?? [], content: latest.note.content_json }
      setTitle(snapshotRef.current.title); setCourseName(snapshotRef.current.courseName); setTagText(snapshotRef.current.tags.join(', '))
      editor?.commands.setContent(snapshotRef.current.content, { emitUpdate: false })
      clearDraft(userId, note.id); storeNote(userId, latest.note); onReplace(latest.note)
      storedRevisionRef.current = revisionRef.current
      setDraftStored(true); setSaveState('saved'); setMessage('Loaded the server version.')
    } catch (cause) {
      conflictRef.current = true
      setSaveState('conflict')
      setMessage(cause instanceof Error ? `The conflict is still unresolved: ${cause.message}` : 'The conflict is still unresolved. Try again when you are online.')
    } finally {
      setResolving(false)
      editor?.setEditable(true)
    }
  }
  const copyRecovery = async () => {
    const copied = await copyRecoveryText(snapshotRef.current)
    setMessage(copied
      ? 'Copied the current title, details, text, and LaTeX to the clipboard.'
      : 'ScholarCal could not access the clipboard. Keep the app open and choose Keep my version when you are online.')
  }

  return <div className="screen-content note-editor-screen" aria-busy={resolving}>
    {/* The keyboard is dismissed before the editor unmounts. Tearing down a
        focused contenteditable mid keyboard transition is what left the web
        view at the wrong scale, and every other tab broken with it. */}
    <header className="note-editor-header"><button className="icon-button" aria-label="Back to notes" disabled={resolving} onClick={() => { void dismissKeyboard().finally(onBack) }}><ArrowLeft /></button><SaveIndicator state={saveState} /></header>
    <input className="note-title-input" aria-label="Note title" value={title} maxLength={300} disabled={resolving} placeholder="Untitled note" onChange={(event) => updateTitle(event.target.value)} />
    <div className="note-details-row"><input aria-label="Course" value={courseName} maxLength={200} disabled={resolving} placeholder="Course (optional)" onChange={(event) => updateCourse(event.target.value)} /><input aria-label="Tags" value={tagText} maxLength={3_250} disabled={resolving} placeholder="Tags, separated by commas" onChange={(event) => updateTags(event.target.value)} /></div>
    {message ? <div className={`notice ${saveState === 'conflict' || saveState === 'error' ? 'error' : ''}`}><TriangleAlert /> <span>{message}</span></div> : null}
    {saveState === 'conflict' ? <div className="conflict-actions"><button className="button secondary" disabled={!draftStored || resolving} onClick={() => void useServer()}>Use server version</button>{!draftStored ? <button className="button secondary" disabled={resolving} onClick={() => void copyRecovery()}>Copy recovery text</button> : null}<button className="button primary" disabled={resolving} onClick={() => void keepMine()}>Keep my version</button></div> : null}
    {editor ? <EditorToolbar editor={editor} disabled={resolving} openEquation={(mode) => setEquation({ mode, latex: '' })} /> : <div className="note-toolbar-loading"><LoaderCircle className="spin" /> Opening editor…</div>}
    <div className="note-page"><EditorContent editor={editor} /></div>
    {equation ? <EquationEditor target={equation} onClose={() => setEquation(null)} onSubmit={submitEquation} /> : null}
  </div>
}

export function NotesScreen({ targetId, onOpenSubscriptions }: { targetId?: string; onOpenSubscriptions: () => void }) {
  const online = useOnlineStatus()
  const { user } = useMobileAuth()
  const userId = user?.id ?? 'anonymous'
  const listCacheKey = scopedCacheKey(userId, 'notes')
  const cached = readCache<NoteSummary[]>(listCacheKey)
  const [notes, setNotes] = useState<NoteSummary[]>(cached?.data ?? [])
  const [selected, setSelected] = useState<Note | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const [query, setQuery] = useState('')
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [page, setPage] = useState(Math.max(1, Math.ceil((cached?.data.length ?? 0) / NOTES_PAGE_SIZE)))
  const [hasMore, setHasMore] = useState((cached?.data.length ?? 0) >= NOTES_PAGE_SIZE)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [usageLimit, setUsageLimit] = useState<UsageLimitPayload | null>(null)
  const [cachedAt, setCachedAt] = useState<string | null>(cached?.savedAt ?? null)
  const [studying, setStudying] = useState(targetId === STUDY_TARGET)
  const handledTargetRef = useRef<string | null>(null)
  const createMutationRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!navigator.onLine) return
    try {
      const result = await apiJson<NotesListResponse>(`/api/notes?limit=${NOTES_PAGE_SIZE}&page=1`)
      setNotes(result.notes)
      setPage(1)
      setHasMore(result.count !== null ? result.notes.length < result.count : result.notes.length === result.limit)
      setCachedAt(writeCache(listCacheKey, result.notes).savedAt)
      setError(null)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to load notes.') }
  }, [listCacheKey])

  const loadMore = async () => {
    if (!navigator.onLine || loadingMore || !hasMore) return
    setLoadingMore(true)
    setError(null)
    try {
      const nextPage = page + 1
      const result = await apiJson<NotesListResponse>(`/api/notes?limit=${NOTES_PAGE_SIZE}&page=${nextPage}`)
      const mergedById = new Map(notes.map((item) => [item.id, item]))
      result.notes.forEach((item) => mergedById.set(item.id, item))
      const merged = [...mergedById.values()]
      setNotes(merged)
      setPage(nextPage)
      setHasMore(result.count !== null
        ? nextPage * result.limit < result.count
        : result.notes.length === result.limit)
      setCachedAt(writeCache(listCacheKey, merged).savedAt)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to load more notes.')
    } finally {
      setLoadingMore(false)
    }
  }

  const openNote = useCallback(async (id: string) => {
    setLoadingId(id); setError(null)
    const stored = readStoredNote(userId, id)
    if (!navigator.onLine) {
      if (stored) setSelected(stored)
      else setError('Open this note once while online to make it available offline.')
      setLoadingId(null)
      return
    }
    try {
      const result = await apiJson<{ note: Note }>(`/api/notes/${encodeURIComponent(id)}`)
      storeNote(userId, result.note); setSelected(result.note)
    } catch (cause) {
      if (stored) setSelected(stored)
      else setError(cause instanceof Error ? cause.message : 'Unable to open note.')
    } finally { setLoadingId(null) }
  }, [userId])

  useEffect(() => { void load() }, [load, online])

  const pull = usePullToRefresh(load)
  useEffect(() => {
    if (!targetId || handledTargetRef.current === targetId) return
    handledTargetRef.current = targetId
    // STD-006: a study nudge opens the Study view, not a note.
    if (targetId === STUDY_TARGET) { setSelected(null); setStudying(true); return }
    void openNote(targetId)
  }, [openNote, targetId])

  const create = async () => {
    setCreating(true); setError(null)
    try {
      const mutationId = createMutationRef.current ?? crypto.randomUUID()
      createMutationRef.current = mutationId
      const result = await postJson<{ note: Note }>('/api/notes', { title: 'Untitled note', content_json: EMPTY_DOCUMENT, tags: [], client_mutation_id: mutationId })
      createMutationRef.current = null
      storeNote(userId, result.note)
      setNotes((current) => [result.note, ...current.filter((item) => item.id !== result.note.id)])
      setSelected(result.note)
      setUsageLimit(null)
    } catch (cause) {
      const reachedLimit = cause instanceof ApiError ? parseUsageLimitPayload(cause.payload) : null
      if (reachedLimit) setUsageLimit(reachedLimit)
      else setError(cause instanceof Error ? cause.message : 'Unable to create note.')
    }
    finally { setCreating(false) }
  }

  const updateSummary = (note: Note) => setNotes((current) => [note, ...current.filter((item) => item.id !== note.id)])

  const startSelecting = (id: string) => { setSelectMode(true); setSelectedIds(new Set([id])) }
  const toggleSelected = (id: string) => setSelectedIds((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const exitSelectMode = () => { setSelectMode(false); setSelectedIds(new Set()) }

  const deleteSelected = async () => {
    const ids = [...selectedIds]
    if (ids.length === 0) return
    if (!window.confirm(`Delete ${ids.length} note${ids.length === 1 ? '' : 's'}? This can't be undone.`)) return
    setDeleting(true); setError(null)
    const failed: string[] = []
    for (const id of ids) {
      try { await apiJson(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }) }
      catch { failed.push(id) }
    }
    setNotes((current) => current.filter((note) => !ids.includes(note.id) || failed.includes(note.id)))
    if (failed.length > 0) setError(`${failed.length} note${failed.length === 1 ? '' : 's'} could not be deleted. Try again.`)
    setDeleting(false)
    setSelectMode(false)
    setSelectedIds(new Set(failed))
  }

  const filtered = notes.filter((note) => !note.archived && `${note.title} ${note.course_name ?? ''} ${(note.tags ?? []).join(' ')} ${excerpt(note)}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned) || new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())

  if (studying && !selected) return <StudyDeck onClose={() => setStudying(false)} onOpenNote={(id) => { void openNote(id) }} />

  if (selected) return <NoteEditor key={selected.id} note={selected} userId={userId} online={online} onBack={() => { setSelected(null); void load() }} onSaved={updateSummary} onReplace={(note) => { setSelected(note); updateSummary(note) }} />

  return <div className="screen-content notes-screen" {...pull.handlers}>
    <div className="pull-indicator" style={{ height: pull.distance }} aria-hidden={pull.distance === 0}>
      {pull.refreshing
        ? <LoaderCircle className="spin" />
        : <ArrowDown style={{ opacity: pullProgress(pull.distance) }} />}
    </div>
    {!online ? <OfflineBanner savedAt={cachedAt} /> : null}
    <header className="screen-header">
      {selectMode ? (
        <>
          <div><p className="eyebrow">NOTES</p><h1>{selectedIds.size} selected</h1></div>
          <div className="screen-header-actions">
            <button className="button secondary" onClick={exitSelectMode}>Cancel</button>
            <button className="icon-button danger" aria-label="Delete selected notes" disabled={selectedIds.size === 0 || deleting} onClick={() => void deleteSelected()}>{deleting ? <LoaderCircle className="spin" /> : <Trash2 />}</button>
          </div>
        </>
      ) : (
        <>
          <p className="eyebrow">NOTES</p>
          <div className="screen-header-actions">
            <button className="icon-button" aria-label="Study flashcards" onClick={() => setStudying(true)}><Layers /></button>
            {filtered.length > 0 ? <button className="button secondary" onClick={() => setSelectMode(true)}>Select</button> : null}
            <button className="icon-button primary-icon" aria-label="New note" disabled={!online || creating} onClick={() => void create()}>{creating ? <LoaderCircle className="spin" /> : <Plus />}</button>
          </div>
        </>
      )}
    </header>
    <div className="note-search"><Search /><input aria-label="Search notes" value={query} placeholder="Search notes, courses, and tags" onChange={(event) => setQuery(event.target.value)} /></div>
    {usageLimit ? <PlanLimitNotice limit={usageLimit} onDismiss={() => setUsageLimit(null)} onViewPlans={onOpenSubscriptions} /> : null}
    {error ? <div className="notice error">{error}</div> : null}
    <div className="note-list">
      {filtered.length === 0 ? <div className="empty-state"><NotebookPen /><h3>{query ? 'No matching notes yet' : 'Your notebook is ready'}</h3><p>{query ? (hasMore ? 'Load more notes or try another title, course, or tag.' : 'Try another title, course, or tag.') : 'Create a rich note with checklists, structure, and editable math.'}</p>{!query ? <button className="button primary" disabled={!online || creating} onClick={() => void create()}><Plus /> New note</button> : null}</div> : null}
      {filtered.map((note) => (
        <NoteCard
          key={note.id}
          note={note}
          selectMode={selectMode}
          selected={selectedIds.has(note.id)}
          loading={loadingId === note.id}
          onOpen={() => void openNote(note.id)}
          onToggleSelect={() => toggleSelected(note.id)}
          onLongPress={() => startSelecting(note.id)}
        />
      ))}
      {hasMore ? <button className="button secondary note-load-more" disabled={!online || loadingMore} onClick={() => void loadMore()}>{loadingMore ? <><LoaderCircle className="spin" /> Loading notes…</> : 'Load more notes'}</button> : null}
    </div>
  </div>
}
