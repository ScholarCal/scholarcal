'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookOpenText, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { PlanLimitNotice } from '@/components/billing/PlanLimitNotice'
import { useToast } from '@/components/ui/use-toast'
import { useAuth } from '@/providers/AuthProvider'
import { parseUsageLimitPayload, type UsageLimitPayload } from '@/lib/billing/usageLimit'

import { EMPTY_NOTE_DOCUMENT } from './noteDocument'
import { NoteList } from './NoteList'
import { FlashcardStudy } from './FlashcardStudy'
import type { EditableNote, NoteRecord, NoteResponse, NotesListResponse } from './noteTypes'
import { DEFAULT_NOTES_SCOPE, notesListUrl, type NotesScope } from './noteSharingUi'
import dynamic from 'next/dynamic'

const loadNoteEditor = () => import('./NoteWorkspaceEditor')
const NoteWorkspaceEditor = dynamic(() => loadNoteEditor().then((m) => m.NoteWorkspaceEditor), {
  loading: () => <p role="status" className="p-6 text-muted-foreground">Loading editor…</p>,
})

const NOTES_PAGE_SIZE = 100

function normalizeNote(note: NoteRecord): NoteRecord {
  return {
    ...note,
    title: note.title || 'Untitled note',
    version: Number.isInteger(note.version) ? note.version : 1,
    tags: Array.isArray(note.tags) ? note.tags : [],
    is_pinned: Boolean(note.is_pinned),
  }
}

export function NotesWorkspace({ initialNoteId, initialStudy = false }: { initialNoteId?: string; initialStudy?: boolean }) {
  const { user, loading: authLoading } = useAuth()
  const { toast } = useToast()
  const [notes, setNotes] = useState<NoteRecord[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(initialNoteId ?? null)
  const [mobileEditorOpen, setMobileEditorOpen] = useState(Boolean(initialNoteId))
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [usageLimit, setUsageLimit] = useState<UsageLimitPayload | null>(null)
  const createMutationRef = useRef<string | null>(null)
  // STD-006: `/notes?study=due` (the study nudge link) opens the Study view.
  const [studyOpen, setStudyOpen] = useState(initialStudy)
  // ORG-007: mine / shared with me / one organization's notes.
  const [scope, setScope] = useState<NotesScope>(DEFAULT_NOTES_SCOPE)
  const [organizations, setOrganizations] = useState<Array<{ id: string; name: string }>>([])

  useEffect(() => {
    void fetch('/api/notes/organizations', { credentials: 'include' })
      .then((response) => response.ok ? response.json() : { organizations: [] })
      .then((body) => setOrganizations(Array.isArray(body.organizations) ? body.organizations : []))
      .catch(() => {})
  }, [])

  const loadNotes = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const response = await fetch(notesListUrl(scope, 1, NOTES_PAGE_SIZE), { credentials: 'include' })
      const body = await response.json().catch(() => ({})) as NotesListResponse
      if (!response.ok) throw new Error(body.error ?? 'Could not load notes.')
      const loaded = (body.notes ?? []).map(normalizeNote)
      setNotes(loaded)
      setPage(1)
      setHasMore(typeof body.count === 'number'
        ? loaded.length < body.count
        : loaded.length === (body.limit ?? NOTES_PAGE_SIZE))
      setSelectedId((current) => {
        // Preserve a deep-linked id even when it is beyond the first list
        // page; the detail loader below will fetch and prepend it.
        if (current) return current
        return loaded[0]?.id ?? null
      })
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : 'Could not load notes.')
    } finally {
      setLoading(false)
    }
  }, [scope])

  const loadMoreNotes = async () => {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    try {
      const nextPage = page + 1
      const response = await fetch(notesListUrl(scope, nextPage, NOTES_PAGE_SIZE), { credentials: 'include' })
      const body = await response.json().catch(() => ({})) as NotesListResponse
      if (!response.ok) throw new Error(body.error ?? 'Could not load more notes.')
      const incoming = (body.notes ?? []).map(normalizeNote)
      setNotes((current) => {
        const merged = new Map(current.map((note) => [note.id, note]))
        incoming.forEach((note) => merged.set(note.id, { ...merged.get(note.id), ...note }))
        return [...merged.values()]
      })
      setPage(nextPage)
      setHasMore(typeof body.count === 'number'
        ? nextPage * (body.limit ?? NOTES_PAGE_SIZE) < body.count
        : incoming.length === (body.limit ?? NOTES_PAGE_SIZE))
    } catch (cause) {
      toast({
        title: 'Could not load more notes',
        description: cause instanceof Error ? cause.message : 'Try again.',
        variant: 'destructive',
      })
    } finally {
      setLoadingMore(false)
    }
  }

  useEffect(() => {
    void loadNotes()
  }, [loadNotes])

  const selected = useMemo(
    () => notes.find((note) => note.id === selectedId) ?? null,
    [notes, selectedId],
  )

  useEffect(() => {
    if (!selectedId) return
    // Download editor code alongside the note request, not after it completes.
    void loadNoteEditor().catch(() => {})
    if (selected && Object.prototype.hasOwnProperty.call(selected, 'content_json')) {
      setDetailLoading(false)
      return
    }

    let cancelled = false
    setDetailLoading(true)
    void fetch(`/api/notes/${encodeURIComponent(selectedId)}`, { credentials: 'include' })
      .then(async (response) => {
        const body = await response.json().catch(() => ({})) as NoteResponse
        if (!response.ok || !body.note) throw new Error(body.error ?? 'Could not load this note.')
        if (cancelled) return
        const detailed = normalizeNote(body.note)
        setNotes((current) => {
          const exists = current.some((note) => note.id === detailed.id)
          return exists
            ? current.map((note) => note.id === detailed.id ? { ...note, ...detailed } : note)
            : [detailed, ...current]
        })
      })
      .catch((cause) => {
        if (cancelled) return
        toast({
          title: 'Could not open note',
          description: cause instanceof Error ? cause.message : 'Try again.',
          variant: 'destructive',
        })
        setSelectedId((current) => current === selectedId ? notes[0]?.id ?? null : current)
        setMobileEditorOpen(false)
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [notes, selected, selectedId, toast])

  const createNote = async () => {
    setCreating(true)
    try {
      const mutationId = createMutationRef.current ?? crypto.randomUUID()
      createMutationRef.current = mutationId
      const response = await fetch('/api/notes', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Untitled note',
          content_json: EMPTY_NOTE_DOCUMENT,
          tags: [],
          client_mutation_id: mutationId,
        }),
      })
      const rawBody: unknown = await response.json().catch(() => ({}))
      const reachedLimit = parseUsageLimitPayload(rawBody)
      if (!response.ok && reachedLimit) {
        setUsageLimit(reachedLimit)
        return
      }
      const body = rawBody as NoteResponse
      if (!response.ok || !body.note) throw new Error(body.error ?? 'Could not create a note.')
      createMutationRef.current = null
      setUsageLimit(null)
      const created = normalizeNote(body.note)
      setNotes((current) => [created, ...current.filter((note) => note.id !== created.id)])
      setSelectedId(created.id)
      setMobileEditorOpen(true)
    } catch (cause) {
      toast({
        title: 'Note not created',
        description: cause instanceof Error ? cause.message : 'Try again in a moment.',
        variant: 'destructive',
      })
    } finally {
      setCreating(false)
    }
  }

  const updateLocalListItem = (noteId: string, value: EditableNote) => {
    setNotes((current) => current.map((note) => note.id === noteId ? {
      ...note,
      title: value.title || 'Untitled note',
      course_name: value.course_name,
      tags: value.tags,
      is_pinned: value.is_pinned,
    } : note))
  }

  const mergeSavedNote = (saved: NoteRecord) => {
    setNotes((current) => current.map((note) => note.id === saved.id ? normalizeNote({ ...note, ...saved }) : note))
  }

  const deleteNote = async (noteId: string) => {
    const response = await fetch(`/api/notes/${encodeURIComponent(noteId)}`, {
      method: 'DELETE',
      credentials: 'include',
    })
    const body = await response.json().catch(() => ({})) as NoteResponse
    if (!response.ok) {
      toast({ title: 'Could not delete note', description: body.error ?? 'Try again.', variant: 'destructive' })
      return
    }
    setNotes((current) => {
      const remaining = current.filter((note) => note.id !== noteId)
      setSelectedId(remaining[0]?.id ?? null)
      return remaining
    })
    setMobileEditorOpen(false)
    toast({ title: 'Note deleted' })
  }

  if (loading || authLoading) {
    return (
      <div className="grid h-full min-h-[420px] place-items-center">
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading notes…</div>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="grid h-full min-h-[420px] place-items-center p-6 text-center">
        <div><BookOpenText className="mx-auto mb-3 h-9 w-9 text-muted-foreground" /><h1 className="text-lg font-semibold">Sign in to open Notes</h1></div>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="grid h-full min-h-[420px] place-items-center p-6 text-center">
        <div>
          <BookOpenText className="mx-auto mb-3 h-9 w-9 text-muted-foreground" />
          <h1 className="text-lg font-semibold">Notes are unavailable</h1>
          <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
          <Button type="button" variant="outline" className="mt-4" onClick={() => void loadNotes()}>Try again</Button>
        </div>
      </div>
    )
  }

  if (studyOpen) {
    return (
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
        <FlashcardStudy
          onClose={() => setStudyOpen(false)}
          onOpenNote={(noteId) => {
            setStudyOpen(false)
            setSelectedId(noteId)
            setMobileEditorOpen(true)
          }}
        />
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      {usageLimit ? (
        <div className="shrink-0 border-b bg-background p-3">
          <PlanLimitNotice limit={usageLimit} compact onDismiss={() => setUsageLimit(null)} />
        </div>
      ) : null}
      <div className="grid min-h-0 flex-1 md:grid-cols-[310px_minmax(0,1fr)]">
        <aside className={`${mobileEditorOpen ? 'hidden' : 'block'} min-h-0 md:block`} data-tour="notes-list">
          <NoteList
            notes={notes}
            selectedId={selectedId}
            creating={creating}
            hasMore={hasMore}
            loadingMore={loadingMore}
            onCreate={() => void createNote()}
            onLoadMore={() => void loadMoreNotes()}
            onSelect={(noteId) => {
              setSelectedId(noteId)
              setMobileEditorOpen(true)
            }}
            onStudy={() => setStudyOpen(true)}
            scope={scope}
            organizations={organizations}
            onScopeChange={(next) => {
              setSelectedId(null)
              setScope(next)
            }}
          />
        </aside>

        <main className={`${mobileEditorOpen ? 'flex' : 'hidden'} min-h-0 min-w-0 md:flex`}>
          {selected && Object.prototype.hasOwnProperty.call(selected, 'content_json') ? (
            <NoteWorkspaceEditor
              key={selected.id}
              note={selected}
              userScope={user.id}
              onBack={() => setMobileEditorOpen(false)}
              onLocalChange={(value) => updateLocalListItem(selected.id, value)}
              onSaved={mergeSavedNote}
              onDelete={deleteNote}
              organizations={organizations}
              onOrganizationChange={(noteId, organizationId) => setNotes((current) => current.map((item) => item.id === noteId ? { ...item, organization_id: organizationId } : item))}
            />
          ) : detailLoading ? (
            <div className="grid flex-1 place-items-center text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Opening note…</span>
            </div>
          ) : (
            <div className="grid flex-1 place-items-center p-8 text-center">
              <div>
                <BookOpenText className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                <h2 className="text-lg font-semibold">Choose a note or create one</h2>
                <p className="mt-1 text-sm text-muted-foreground">Rich text, visual equations, and LaTeX are ready when you are.</p>
                <Button type="button" className="mt-4" disabled={creating} onClick={() => void createNote()}>
                  Create your first note
                </Button>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
