'use client'

import React, { useMemo, useState } from 'react'
import { BookOpenText, FilePlus2, Layers, Loader2, Mic, Pin, Search, Users } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'

import { noteDocumentPlainText, normalizeNoteDocument } from './noteDocument'
import type { NoteRecord } from './noteTypes'
import type { NotesScope } from './noteSharingUi'

/** `sort_at` is `coalesce(occurred_at, updated_at)`, computed by the database. */
function sortTime(note: NoteRecord): number {
  const value = note.sort_at ?? note.occurred_at ?? note.updated_at
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? 0 : time
}

function updatedLabel(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const elapsed = Date.now() - date.getTime()
  if (elapsed < 60_000) return 'Just now'
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function NoteList({
  notes,
  selectedId,
  creating,
  hasMore,
  loadingMore,
  onCreate,
  onLoadMore,
  onSelect,
  onStudy,
  scope,
  organizations = [],
  onScopeChange,
}: {
  notes: NoteRecord[]
  selectedId: string | null
  creating: boolean
  hasMore: boolean
  loadingMore: boolean
  onCreate: () => void
  onLoadMore: () => void
  onSelect: (noteId: string) => void
  /** STD-006: open the flashcard Study view. */
  onStudy?: () => void
  /** ORG-007: which notes are listed: mine, shared with me, or one organization's. */
  scope?: NotesScope
  organizations?: Array<{ id: string; name: string }>
  onScopeChange?: (scope: NotesScope) => void
}) {
  const [query, setQuery] = useState('')
  // A recorded meeting writes its summary into the note it owns, so this list is
  // the index of both. Most of the time you are looking for one kind or the
  // other, and scanning a mixed list for it is the annoying part.
  const [kind, setKind] = useState<'all' | 'notes' | 'recordings'>('all')

  const visibleNotes = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase()
    return notes
      .filter((note) => !note.archived)
      .filter((note) => {
        if (kind === 'recordings') return Boolean(note.meeting_id)
        if (kind === 'notes') return !note.meeting_id
        return true
      })
      .filter((note) => {
        if (!normalizedQuery) return true
        const documentText = note.excerpt
          ?? noteDocumentPlainText(normalizeNoteDocument(note.content_json, note.content_markdown ?? ''))
        return [note.title, note.course_name ?? '', ...(note.tags ?? []), documentText]
          .some((value) => value.toLocaleLowerCase().includes(normalizedQuery))
      })
      .sort((left, right) => {
        const pinDifference = Number(Boolean(right.is_pinned)) - Number(Boolean(left.is_pinned))
        if (pinDifference !== 0) return pinDifference
        // Same key the server orders by: when the note is about, which for a
        // recording is when it was recorded.
        return sortTime(right) - sortTime(left)
      })
  }, [notes, query, kind])

  return (
    <div className="flex h-full min-h-0 flex-col border-r bg-muted/10">
      <div className="space-y-3 border-b p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Workspace</p>
            <h1 className="text-xl font-bold tracking-tight">Notes</h1>
          </div>
          <div className="flex items-center gap-1.5">
            {onStudy ? (
              <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={onStudy}>
                <Layers className="h-4 w-4" />
                Study
              </Button>
            ) : null}
            <Button type="button" size="sm" className="gap-1.5" disabled={creating} onClick={onCreate}>
              <FilePlus2 className="h-4 w-4" />
              {creating ? 'Creating…' : 'New'}
            </Button>
          </div>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-9 pl-8"
            placeholder="Search notes, courses, or tags"
            aria-label="Search notes"
          />
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Filter by kind">
          {([
            ['all', 'All'],
            ['notes', 'Notes'],
            ['recordings', 'Recordings'],
          ] as const).map(([value, label]) => (
            <Button
              key={value}
              type="button"
              size="sm"
              variant={kind === value ? 'secondary' : 'ghost'}
              className="h-7 px-2.5 text-xs"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        {onScopeChange && scope ? (
          <div className="flex items-center gap-1" role="group" aria-label="Whose notes">
            <Button
              type="button"
              size="sm"
              variant={scope.view === 'shared' ? 'secondary' : 'ghost'}
              className="h-7 gap-1 px-2.5 text-xs"
              aria-pressed={scope.view === 'shared'}
              onClick={() => onScopeChange(scope.view === 'shared' ? { view: 'mine', organizationId: null } : { view: 'shared', organizationId: null })}
            >
              <Users className="h-3 w-3" /> Shared with me
            </Button>
            {organizations.length ? (
              <select
                value={scope.view === 'mine' ? scope.organizationId ?? '' : ''}
                onChange={(event) => onScopeChange({ view: 'mine', organizationId: event.target.value || null })}
                className="ml-auto h-7 max-w-[150px] rounded-md border bg-background px-1.5 text-xs"
                aria-label="Filter by organization"
              >
                <option value="">All organizations</option>
                {organizations.map((organization) => <option key={organization.id} value={organization.id}>{organization.name}</option>)}
              </select>
            ) : null}
          </div>
        ) : null}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-1.5 p-2">
          {visibleNotes.map((note) => {
            const selected = note.id === selectedId
            const preview = note.excerpt
              ?? noteDocumentPlainText(normalizeNoteDocument(note.content_json, note.content_markdown ?? ''))
            return (
              <button
                key={note.id}
                type="button"
                className={cn(
                  'w-full rounded-lg border border-transparent p-3 text-left transition-colors hover:border-border hover:bg-muted/60',
                  selected && 'border-border bg-background shadow-sm',
                )}
                aria-current={selected ? 'page' : undefined}
                onClick={() => onSelect(note.id)}
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {note.meeting_id ? (
                        <Mic className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="From a recording" />
                      ) : null}
                      <p className="truncate text-sm font-semibold">{note.title || 'Untitled note'}</p>
                      {note.is_pinned ? <Pin className="h-3 w-3 shrink-0 fill-current text-primary" aria-label="Pinned" /> : null}
                    </div>
                    {note.course_name ? <p className="mt-0.5 truncate text-[11px] font-medium text-primary/80">{note.course_name}</p> : null}
                    {note.author ? (
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground" data-testid="note-author-badge">
                        {note.author.name}{note.access?.role === 'edit' ? ' · can edit' : ' · view only'}
                      </p>
                    ) : null}
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {preview || 'Empty note'}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                      <span>{updatedLabel(note.updated_at)}</span>
                      {(note.tags?.length ?? 0) > 0 ? <span className="truncate">{note.tags?.slice(0, 2).join(' · ')}</span> : null}
                    </div>
                  </div>
                </div>
              </button>
            )
          })}

          {visibleNotes.length === 0 ? (
            <div className="grid place-items-center px-5 py-16 text-center">
              <BookOpenText className="mb-3 h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-medium">{query ? 'No matching notes yet' : 'Your notebook is ready'}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {query && hasMore ? 'Load more notes or try another title, course, tag, or phrase.' : query ? 'Try another title, course, tag, or phrase.' : 'Create a note for a lecture, study session, or idea.'}
              </p>
            </div>
          ) : null}

          {hasMore ? (
            <Button type="button" variant="outline" className="mt-2 w-full gap-2" disabled={loadingMore} onClick={onLoadMore}>
              {loadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {loadingMore ? 'Loading notes…' : 'Load more notes'}
            </Button>
          ) : null}
        </div>
      </ScrollArea>
    </div>
  )
}
