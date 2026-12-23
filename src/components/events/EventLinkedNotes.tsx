'use client'

import React, { useEffect, useState } from 'react'
import { FilePlus2, FileText, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useToast } from '@/components/ui/use-toast'

type LinkedNote = {
  id: string
  title: string
  author?: { name: string } | null
  access?: { role: string } | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Title for a new writeup note. */
export function writeupTitle(eventTitle: string | null | undefined): string {
  const base = (eventTitle ?? '').trim() || 'event'
  return `Writeup: ${base}`.slice(0, 300)
}

/**
 * ORG-009: "Notes for this event" on the event detail, plus a "Write up"
 * button that creates a note linked to the event (tagged with the event's
 * organization when it is on an organization calendar) and opens it.
 * Only notes the viewer can read are listed. Renders nothing for events that
 * are not ScholarCal events (external or virtual ids).
 */
export function EventLinkedNotes({ eventId, eventTitle }: { eventId: string; eventTitle?: string | null }) {
  const { toast } = useToast()
  const [notes, setNotes] = useState<LinkedNote[] | null>(null)
  const [creating, setCreating] = useState(false)
  const valid = UUID.test(eventId)

  useEffect(() => {
    if (!valid) return
    let cancelled = false
    void fetch(`/api/events/${encodeURIComponent(eventId)}/notes`, { credentials: 'include' })
      .then((response) => response.ok ? response.json() : { notes: [] })
      .then((body) => { if (!cancelled) setNotes(Array.isArray(body.notes) ? body.notes : []) })
      .catch(() => { if (!cancelled) setNotes([]) })
    return () => { cancelled = true }
  }, [eventId, valid])

  if (!valid || notes === null) return null

  const writeUp = async () => {
    setCreating(true)
    try {
      const response = await fetch('/api/notes', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: writeupTitle(eventTitle), linked_event_id: eventId, client_mutation_id: crypto.randomUUID() }),
      })
      const body = await response.json().catch(() => ({})) as { note?: { id: string }; error?: string }
      if (!response.ok || !body.note) throw new Error(body.error ?? 'Could not create the writeup.')
      window.location.assign(`/notes/${body.note.id}`)
    } catch (cause) {
      toast({ title: 'Writeup not created', description: cause instanceof Error ? cause.message : undefined, variant: 'destructive' })
      setCreating(false)
    }
  }

  return (
    <div className="space-y-1.5 rounded-lg border p-2.5 text-sm" data-testid="event-linked-notes">
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Notes for this event</span>
        <Button type="button" size="sm" variant="outline" className="ml-auto h-7 gap-1 px-2 text-xs" disabled={creating} onClick={() => void writeUp()}>
          {creating ? <Loader2 className="h-3 w-3 animate-spin" /> : <FilePlus2 className="h-3 w-3" />}
          Write up
        </Button>
      </div>
      {notes.length === 0 ? <p className="text-xs text-muted-foreground">No notes yet.</p> : null}
      {notes.map((note) => (
        <a key={note.id} href={`/notes/${note.id}`} className="flex items-center gap-1.5 truncate text-xs hover:underline">
          <FileText className="h-3 w-3 shrink-0 text-muted-foreground" />
          <span className="truncate">{note.title || 'Untitled note'}</span>
          {note.author?.name ? <span className="shrink-0 text-muted-foreground">· {note.author.name}</span> : null}
        </a>
      ))}
    </div>
  )
}
