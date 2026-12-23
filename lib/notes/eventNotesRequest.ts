import { NextResponse } from 'next/server'
import { z } from 'zod'
import { noteForApi } from './service'
import { listEventLinkedNotes } from './sharing'
import { sharingErrorResponse } from './sharingHttp'

/**
 * ORG-009: notes linked to an event that the caller can read. Used by the
 * session route and the agent route; `db` is the service-role client.
 */
export async function eventLinkedNotesResponse(db: unknown, userId: string, rawEventId: string) {
  const eventId = z.string().uuid().safeParse(rawEventId)
  if (!eventId.success) return NextResponse.json({ error: 'Invalid event id', code: 'EVENT_ID_INVALID' }, { status: 400 })
  try {
    const notes = await listEventLinkedNotes(db, userId, eventId.data)
    return NextResponse.json({ success: true, notes: notes.map((note) => noteForApi(note as { archived_at?: string | null })) })
  } catch (error) {
    const sharing = sharingErrorResponse(error)
    if (sharing) return sharing
    console.error('[events.notes.error]', { error: error instanceof Error ? error.message : String(error) })
    return NextResponse.json({ error: 'Could not load notes for this event', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}
