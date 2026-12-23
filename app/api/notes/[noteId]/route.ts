import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { patchNoteResponse } from '@/lib/notes/writeRequest'
import { createAdminClient } from '@/lib/supabase/admin'
import { accessFor, assertCanDelete, getReadableNote } from '@/lib/notes/sharing'
import { sharingErrorResponse } from '@/lib/notes/sharingHttp'
import {
  NotesServiceError,
  getCanonicalNote,
  noteForApi,
  softDeleteCanonicalNote,
} from '@/lib/notes/service'

export const dynamic = 'force-dynamic'

const noteIdSchema = z.string().uuid()

function serviceErrorResponse(error: unknown) {
  if (!(error instanceof NotesServiceError)) return null
  const status = error.code === 'NOTE_NOT_FOUND'
    ? 404
    : error.code === 'NOTE_VERSION_CONFLICT' || error.code === 'NOTE_DUPLICATE_SOURCE' || error.code === 'NOTE_MUTATION_REUSED'
      ? 409
      : error.code === 'NOTE_PARENT_INVALID'
        ? 400
        : 500
  return NextResponse.json({ error: error.message, code: error.code }, { status })
}

async function authenticatedNoteRequest(request: Request, params: Promise<{ noteId: string }>, write = false) {
  const auth = await authenticateRequest(request, write ? { apiKeyScope: 'agent:write' } : undefined)
  if (!auth) return { ok: false, response: NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 }) } as const
  const parsedId = noteIdSchema.safeParse((await params).noteId)
  if (!parsedId.success) {
    return { ok: false, response: NextResponse.json({ error: 'Invalid note id', code: 'NOTE_ID_INVALID' }, { status: 400 }) } as const
  }
  return { ok: true, auth, noteId: parsedId.data } as const
}

export async function GET(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const context = await authenticatedNoteRequest(request, params)
  if (!context.ok) return context.response

  try {
    const note = await getCanonicalNote({ db: context.auth.supabase as any, userId: context.auth.user.id, noteId: context.noteId })
    return NextResponse.json({ success: true, note: { ...noteForApi(note), access: accessFor('author', 'author') } }, { headers: { ETag: `"note-${note.version}"` } })
  } catch (error) {
    // ORG-007: a note shared with the caller or tagged with their organization.
    if (error instanceof NotesServiceError && error.code === 'NOTE_NOT_FOUND') {
      try {
        const shared = await getReadableNote(createAdminClient() as any, context.auth.user.id, context.noteId)
        return NextResponse.json(
          { success: true, note: { ...noteForApi(shared.note), access: shared.access, author: shared.author } },
          { headers: { ETag: `"note-${shared.note.version}"` } },
        )
      } catch (sharedError) {
        const sharing = sharingErrorResponse(sharedError)
        if (sharing) return sharing
        console.error('[notes.get.shared_error]', { error: sharedError instanceof Error ? sharedError.message : String(sharedError) })
      }
    }
    const known = serviceErrorResponse(error)
    if (known) return known
    console.error('[notes.get.error]', { error: error instanceof Error ? error.message : String(error), userId: context.auth.user.id, noteId: context.noteId })
    return NextResponse.json({ error: 'Could not load note', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const context = await authenticatedNoteRequest(request, params, true)
  if (!context.ok) return context.response

  const { auth, noteId } = context
  return patchNoteResponse(request, {
    db: auth.supabase, userId: auth.user.id, noteId,
    sharingDb: () => createAdminClient(),
    actor: auth.authMode === 'api_key' ? { keyId: auth.keyId } : undefined,
  })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const context = await authenticatedNoteRequest(request, params)
  if (!context.ok) return context.response

  try {
    const deleted = await softDeleteCanonicalNote({ db: context.auth.supabase as any, userId: context.auth.user.id, noteId: context.noteId })
    return NextResponse.json({ success: true, deleted })
  } catch (error) {
    // Only the author deletes: a reader gets 403, anyone else 404.
    if (error instanceof NotesServiceError && error.code === 'NOTE_NOT_FOUND') {
      try {
        await assertCanDelete(createAdminClient() as any, context.auth.user.id, context.noteId)
      } catch (accessError) {
        const sharing = sharingErrorResponse(accessError)
        if (sharing) return sharing
      }
    }
    const known = serviceErrorResponse(error)
    if (known) return known
    console.error('[notes.delete.error]', { error: error instanceof Error ? error.message : String(error), userId: context.auth.user.id, noteId: context.noteId })
    return NextResponse.json({ error: 'Could not delete note', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}
