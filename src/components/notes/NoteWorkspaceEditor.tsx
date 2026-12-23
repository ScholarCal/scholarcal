'use client'

import { useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  CloudOff,
  Download,
  FileText,
  FileType,
  Loader2,
  Mic,
  Pencil,
  Pin,
  PinOff,
  Printer,
  RefreshCw,
  Save,
  Share2,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import Link from 'next/link'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  canApplyConflictReload,
  useNoteAutosave,
  readLocalNoteDraft,
  shouldReviewLocalNoteDraft,
  type StoredNoteDraft,
} from '@/hooks/useNoteAutosave'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import dynamic from 'next/dynamic'

const DrawingCanvas = dynamic(() => import('./DrawingCanvas').then((m) => m.DrawingCanvas), {
  ssr: false,
  loading: () => <p role="status" className="p-6 text-muted-foreground">Loading drawing tools…</p>,
})
import { NoteEditor, type NoteEditorHandle } from './NoteEditor'
import { noteDocumentPlainText, noteDocumentToMarkdown, normalizeNoteDocument } from './noteDocument'
import type { EditableNote, NoteRecord } from './noteTypes'
import { NoteShareDialog } from './NoteShareDialog'
import { isAuthorNote, isReadOnlyNote, sharedBadgeLabel } from './noteSharingUi'

export function noteRecordToEditable(note: NoteRecord): EditableNote {
  const content = normalizeNoteDocument(note.content_json, note.content_markdown ?? '')
  return {
    title: note.title || 'Untitled note',
    content_json: content,
    content_markdown: note.content_markdown ?? noteDocumentToMarkdown(content),
    course_name: note.course_name?.trim() || null,
    tags: Array.isArray(note.tags) ? note.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    is_pinned: Boolean(note.is_pinned),
  }
}

function recoveredEditableNote(note: NoteRecord, local: StoredNoteDraft | null): EditableNote {
  const serverValue = noteRecordToEditable(note)
  if (!local) return serverValue
  return {
    ...serverValue,
    ...local.value,
    content_json: normalizeNoteDocument(local.value.content_json, local.value.content_markdown),
    tags: Array.isArray(local.value.tags) ? local.value.tags : serverValue.tags,
  }
}

function saveStatusLabel(status: ReturnType<typeof useNoteAutosave>['status'], lastSavedAt: string | null) {
  switch (status) {
    case 'editing': return { icon: Save, text: 'Editing' }
    case 'saving': return { icon: Loader2, text: 'Saving…', spin: true }
    case 'saved': return {
      icon: Check,
      text: lastSavedAt ? `Saved ${new Date(lastSavedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Saved',
    }
    case 'offline': return { icon: CloudOff, text: 'Offline draft' }
    case 'conflict': return { icon: TriangleAlert, text: 'Needs review' }
    case 'error': return { icon: TriangleAlert, text: 'Save failed' }
    default: return { icon: Check, text: 'Ready' }
  }
}

export function NoteWorkspaceEditor({
  note,
  userScope,
  onBack,
  onLocalChange,
  onSaved,
  onDelete,
  organizations = [],
  onOrganizationChange,
}: {
  note: NoteRecord
  userScope: string
  onBack: () => void
  onLocalChange: (value: EditableNote) => void
  onSaved: (note: NoteRecord) => void
  onDelete: (noteId: string) => Promise<void>
  /** ORG-007: organizations the author can tag this note with. */
  organizations?: Array<{ id: string; name: string }>
  onOrganizationChange?: (noteId: string, organizationId: string | null) => void
}) {
  // ORG-007: someone else's note. View shares are read-only; edit shares may
  // change the title and text only. Only the author pins, tags, deletes, shares.
  const isAuthor = isAuthorNote(note)
  const readOnly = isReadOnlyNote(note)
  const sharedLabel = sharedBadgeLabel(note)
  const [shareOpen, setShareOpen] = useState(false)
  const [recovery] = useState(() => {
    const serverValue = noteRecordToEditable(note)
    const local = readLocalNoteDraft(userScope, note.id)
    return {
      serverValue,
      value: recoveredEditableNote(note, local),
      needsReview: shouldReviewLocalNoteDraft(note.version, note.last_mutation_id, local),
    }
  })
  const [draft, setDraft] = useState<EditableNote>(recovery.value)
  const [tagsInput, setTagsInput] = useState(() => draft.tags.join(', '))
  // Which surface the note is showing. Not persisted: reopening a note should
  // land on its text, which is what most notes are.
  const [surface, setSurface] = useState<'write' | 'draw'>('write')
  const [deleting, setDeleting] = useState(false)
  const [reloadingConflict, setReloadingConflict] = useState(false)
  const [conflictResolutionMessage, setConflictResolutionMessage] = useState<string | null>(null)
  const editorRef = useRef<NoteEditorHandle>(null)
  const localRevisionRef = useRef(0)
  const persistableDraft = useMemo<EditableNote>(() => ({
    ...draft,
    title: draft.title.trim() || 'Untitled note',
    course_name: draft.course_name?.trim() || null,
    tags: draft.tags.map((tag) => tag.trim().slice(0, 64)).filter(Boolean).slice(0, 50),
  }), [draft])

  const autosave = useNoteAutosave({
    noteId: note.id,
    userScope,
    initialVersion: note.version,
    initialValue: recovery.serverValue,
    value: persistableDraft,
    initialConflictNote: recovery.needsReview ? note : null,
    acknowledgedMutationId: note.last_mutation_id,
    onSaved,
  })
  const status = saveStatusLabel(autosave.status, autosave.lastSavedAt)
  const StatusIcon = status.icon

  const updateDraft = (next: EditableNote | ((current: EditableNote) => EditableNote)) => {
    localRevisionRef.current += 1
    setDraft((current) => {
      const value = typeof next === 'function' ? next(current) : next
      onLocalChange(value)
      return value
    })
  }

  const reloadLatest = async () => {
    if (reloadingConflict) return
    const startRevision = localRevisionRef.current
    setReloadingConflict(true)
    setConflictResolutionMessage(null)
    try {
      const latest = await autosave.fetchLatest()
      if (!latest) {
        setConflictResolutionMessage('Could not load the latest version. Your local draft was not changed.')
        return
      }
      if (!canApplyConflictReload(startRevision, localRevisionRef.current)) {
        setConflictResolutionMessage('You edited this note while the latest version was loading, so ScholarCal kept your local draft. Choose again when you are ready.')
        return
      }
      const value = noteRecordToEditable(latest)
      setDraft(value)
      setTagsInput(value.tags.join(', '))
      editorRef.current?.replaceDocument(value.content_json)
      autosave.resetBaseline(latest.version, value)
      onSaved(latest)
    } catch {
      setConflictResolutionMessage('Could not load the latest version. Your local draft was not changed.')
    } finally {
      setReloadingConflict(false)
    }
  }

  const download = (contents: BlobPart, extension: string, mimeType: string) => {
    const blob = new Blob([contents], { type: mimeType })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${fileStem()}.${extension}`
    link.click()
    URL.revokeObjectURL(url)
  }

  const fileStem = () =>
    persistableDraft.title.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'scholarcal-note'

  /**
   * Print the note, which is also how a browser saves a PDF.
   *
   * Deliberately not a generated document. The note's maths is rendered by
   * KaTeX in this page already; printing reuses that rendering, so the PDF
   * matches what the user is looking at. Building a PDF server-side would mean
   * a second renderer that has to be kept in agreement with the first.
   */
  const printNote = () => {
    document.body.dataset.printNote = 'true'
    const cleanup = () => {
      delete document.body.dataset.printNote
      window.removeEventListener('afterprint', cleanup)
    }
    window.addEventListener('afterprint', cleanup)
    window.print()
    // Safari does not always fire afterprint; do not leave the page stuck in
    // its print layout if it does not.
    window.setTimeout(cleanup, 3000)
  }

  const exportMarkdown = () => {
    const blob = new Blob([persistableDraft.content_markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${persistableDraft.title.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'scholarcal-note'}.md`
    link.click()
    URL.revokeObjectURL(url)
  }

  const remove = async () => {
    if (!window.confirm(`Delete “${persistableDraft.title}”? This cannot be undone.`)) return
    setDeleting(true)
    try {
      await onDelete(note.id)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      <header className="border-b bg-background px-3 py-3 md:px-5">
        <div className="flex items-center gap-2">
          <Button type="button" size="icon" variant="ghost" className="md:hidden" aria-label="Back to notes" onClick={onBack}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <Input
            value={draft.title}
            onChange={(event) => updateDraft((current) => ({ ...current, title: event.target.value }))}
            readOnly={readOnly}
            className="h-auto flex-1 border-0 bg-transparent px-1 text-lg font-semibold shadow-none focus-visible:ring-0 md:text-xl"
            placeholder="Untitled note"
            maxLength={300}
            aria-label="Note title"
          />
          <Badge variant="outline" className="hidden shrink-0 gap-1 font-normal sm:inline-flex">
            <StatusIcon className={`h-3 w-3 ${status.spin ? 'animate-spin' : ''}`} />
            {status.text}
          </Badge>
          {sharedLabel ? (
            <Badge variant="secondary" className="shrink-0 font-normal" data-testid="shared-note-badge">{sharedLabel}</Badge>
          ) : null}
          {isAuthor ? (
            <Button type="button" size="icon" variant="ghost" aria-label="Share note" onClick={() => setShareOpen(true)}>
              <Share2 className="h-4 w-4" />
            </Button>
          ) : null}
          {isAuthor ? (
          <Button
            type="button"
            size="icon"
            variant={draft.is_pinned ? 'secondary' : 'ghost'}
            aria-label={draft.is_pinned ? 'Unpin note' : 'Pin note'}
            onClick={() => updateDraft((current) => ({ ...current, is_pinned: !current.is_pinned }))}
          >
            {draft.is_pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
          </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="icon" variant="ghost" aria-label="Download note">
                <Download className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={printNote}>
                <Printer className="mr-2 h-4 w-4" />
                Save as PDF
              </DropdownMenuItem>
              <DropdownMenuItem onClick={exportMarkdown}>
                <FileText className="mr-2 h-4 w-4" />
                Markdown (.md)
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => download(
                  noteDocumentPlainText(persistableDraft.content_json),
                  'txt',
                  'text/plain;charset=utf-8',
                )}
              >
                <FileType className="mr-2 h-4 w-4" />
                Plain text (.txt)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {isAuthor ? (
          <Button type="button" size="icon" variant="ghost" aria-label="Delete note" disabled={deleting} onClick={() => void remove()}>
            {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          </Button>
          ) : null}
        </div>
        {isAuthor ? (
          <NoteShareDialog
            noteId={note.id}
            open={shareOpen}
            onOpenChange={setShareOpen}
            organizationId={note.organization_id ?? null}
            organizations={organizations}
            onOrganizationChange={(organizationId) => onOrganizationChange?.(note.id, organizationId)}
          />
        ) : null}

        {isAuthor ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Input
            value={draft.course_name ?? ''}
            onChange={(event) => updateDraft((current) => ({ ...current, course_name: event.target.value || null }))}
            placeholder="Course (optional)"
            maxLength={200}
            className="h-8 text-xs"
            aria-label="Course"
          />
          <Input
            value={tagsInput}
            onChange={(event) => {
              const value = event.target.value
              setTagsInput(value)
              updateDraft((current) => ({
                ...current,
                tags: value.split(',').map((tag) => tag.trim()).filter(Boolean),
              }))
            }}
            placeholder="Tags, separated by commas"
            maxLength={500}
            className="h-8 text-xs"
            aria-label="Tags"
          />
        </div>
        ) : null}
        <div className="mt-2 flex items-center justify-between sm:hidden">
          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
            <StatusIcon className={`h-3 w-3 ${status.spin ? 'animate-spin' : ''}`} /> {status.text}
          </span>
          <Button asChild type="button" size="sm" variant="ghost" className="h-7 gap-1 text-xs">
            <Link href="/meetings"><Mic className="h-3.5 w-3.5" /> Lecture recorder</Link>
          </Button>
        </div>
      </header>

      {(autosave.status === 'conflict' || autosave.status === 'error' || autosave.status === 'offline') ? (
        <div className="px-3 pt-3 md:px-5">
          <Alert variant={autosave.status === 'error' ? 'destructive' : 'default'}>
            <TriangleAlert className="h-4 w-4" />
            <AlertTitle>
              {autosave.status === 'conflict' ? 'This note changed somewhere else' : autosave.status === 'offline' ? 'Working offline' : 'ScholarCal could not save'}
            </AlertTitle>
            <AlertDescription className="mt-1">
              <p>{conflictResolutionMessage ?? autosave.error ?? (autosave.status === 'offline' ? 'Your edits are safe on this device and will sync when you reconnect.' : 'Your local draft is still safe.')}</p>
              {autosave.status === 'conflict' ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" className="gap-1" disabled={reloadingConflict} onClick={() => void reloadLatest()}>
                    {reloadingConflict ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} {reloadingConflict ? 'Loading latest…' : 'Reload latest'}
                  </Button>
                  <Button type="button" size="sm" className="gap-1" disabled={reloadingConflict} onClick={() => void autosave.keepLocalAfterConflict()}>
                    <Save className="h-3.5 w-3.5" /> Keep my version
                  </Button>
                </div>
              ) : autosave.status === 'error' ? (
                <Button type="button" size="sm" variant="outline" className="mt-2 gap-1" onClick={() => void autosave.flush()}>
                  <RefreshCw className="h-3.5 w-3.5" /> Retry save
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        </div>
      ) : null}

      {/* Write and Draw sit side by side rather than in one document: the note
          schema is a strict allowlist with no drawing node, and an Excalidraw
          scene would eat its size ceiling on its own. */}
      {/* Drawings stay with the author's account, so shared readers see the text only. */}
      {isAuthor ? (
      <div className="flex items-center gap-1 border-b px-3 py-1.5 md:px-5 print:hidden" role="tablist" data-tour="notes-draw">
        {([['write', 'Write'], ['draw', 'Draw']] as const).map(([value, label]) => (
          <Button
            key={value}
            type="button"
            role="tab"
            size="sm"
            variant={surface === value ? 'secondary' : 'ghost'}
            className="h-7 px-3 text-xs"
            aria-selected={surface === value}
            onClick={() => setSurface(value)}
          >
            {value === 'draw' ? <Pencil className="mr-1.5 h-3 w-3" /> : null}
            {label}
          </Button>
        ))}
      </div>
      ) : null}

      {surface === 'draw' ? (
        // Keyed on the note so switching notes cannot show the previous one's
        // canvas while its own scene loads.
        <div className="min-h-0 flex-1 print:hidden">
          <DrawingCanvas key={note.id} noteId={note.id} />
        </div>
      ) : (
        /* note-print-root is what the print stylesheet keeps visible; the title
           is included so a printed note is not an untitled wall of text. */
        <div className="note-print-root flex min-h-0 flex-1 p-3 md:p-5">
          <h1 className="sr-only print:not-sr-only print:mb-4 print:block print:text-2xl print:font-bold">
            {persistableDraft.title}
          </h1>
          <NoteEditor
            ref={editorRef}
            editable={!readOnly}
            initialContent={draft.content_json}
            onChange={(contentJson, contentMarkdown) => updateDraft((current) => ({
              ...current,
              content_json: contentJson,
              content_markdown: contentMarkdown,
            }))}
          />
        </div>
      )}
    </div>
  )
}
