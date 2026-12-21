import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateRequest } from '@/lib/auth/requestAuth'
import { checkpointNoteSchema, listRevisionsQuerySchema } from '@/lib/notes/schema'
import {
  NotesServiceError,
  checkpointCanonicalNote,
  listCanonicalNoteRevisions,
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

async function contextFor(request: Request, params: Promise<{ noteId: string }>) {
  const auth = await authenticateRequest(request)
  if (!auth) return { ok: false, response: NextResponse.json({ error: 'Unauthorized', code: 'NOTES_UNAUTHORIZED' }, { status: 401 }) } as const
  const noteId = noteIdSchema.safeParse((await params).noteId)
  if (!noteId.success) return { ok: false, response: NextResponse.json({ error: 'Invalid note id', code: 'NOTE_ID_INVALID' }, { status: 400 }) } as const
  return { ok: true, auth, noteId: noteId.data } as const
}

export async function GET(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const context = await contextFor(request, params)
  if (!context.ok) return context.response

  const parsed = listRevisionsQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams.entries()))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'NOTE_REVISIONS_QUERY_INVALID', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    const result = await listCanonicalNoteRevisions({
      db: context.auth.supabase as any,
      userId: context.auth.user.id,
      noteId: context.noteId,
      query: parsed.data,
    })
    return NextResponse.json({ success: true, ...result })
  } catch (error) {
    const known = serviceErrorResponse(error)
    if (known) return known
    console.error('[notes.revisions.list.error]', { error: error instanceof Error ? error.message : String(error), userId: context.auth.user.id, noteId: context.noteId })
    return NextResponse.json({ error: 'Could not load note checkpoints', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ noteId: string }> }) {
  const context = await contextFor(request, params)
  if (!context.ok) return context.response

  const parsed = checkpointNoteSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'NOTE_VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    const result = await checkpointCanonicalNote({
      db: context.auth.supabase as any,
      userId: context.auth.user.id,
      noteId: context.noteId,
      input: parsed.data,
    })
    return NextResponse.json({ success: true, revision: result.revision, idempotent: !result.created }, { status: result.created ? 201 : 200 })
  } catch (error) {
    const known = serviceErrorResponse(error)
    if (known) return known
    console.error('[notes.revisions.create.error]', { error: error instanceof Error ? error.message : String(error), userId: context.auth.user.id, noteId: context.noteId })
    return NextResponse.json({ error: 'Could not create note checkpoint', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}
