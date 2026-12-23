import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireUnmeteredAgentWrite } from '@/lib/credits/agentWritePolicy'
import { CreditError } from '@/lib/credits/live'
import { weeklyUsageLimitFromError, weeklyUsageLimitPayload } from '@/lib/billing/weeklyEntitlements'
import { markdownToNoteDocument, MAX_NOTE_TEXT_LENGTH, NoteDocumentValidationError } from './document'
import { createNoteSchema, patchNoteSchema } from './schema'
import { createCanonicalNote, noteForApi, NotesServiceError, patchCanonicalNote } from './service'
import { patchSharedNote, prepareNoteLinks } from './sharing'
import { sharingErrorResponse } from './sharingHttp'

type NoteWriter = {
  db: unknown
  userId: string
  actor?: { keyId?: string }
  /**
   * ORG-007: service-role client for edits by someone the note was shared
   * with. RLS has no update policy for them, so the shared path checks the
   * 'edit' share itself. Omitted = author-only, as before.
   */
  sharingDb?: unknown | (() => unknown)
}

function hasLinks(input: { organization_id?: unknown; linked_event_id?: unknown }): boolean {
  return input.organization_id !== undefined || input.linked_event_id !== undefined
}

function parseNoteWrite<S extends z.ZodTypeAny>(schema: S, body: unknown): z.SafeParseReturnType<unknown, z.output<S>> {
  return z.preprocess((value, ctx) => {
    if (!value || typeof value !== 'object' || !('markdown' in value)) return value
    const { markdown, ...fields } = value
    if (typeof markdown !== 'string' || markdown.length > MAX_NOTE_TEXT_LENGTH || 'content_json' in fields) {
      ctx.addIssue({ code: 'custom', path: ['markdown'], message: 'Provide valid markdown or content_json, one at a time' })
      return z.NEVER
    }
    try {
      return { ...fields, content_json: markdownToNoteDocument(markdown) }
    } catch (error) {
      if (!(error instanceof NoteDocumentValidationError)) throw error
      ctx.addIssue({ code: 'custom', path: ['markdown'], message: error.message })
      return z.NEVER
    }
  }, schema).safeParse(body)
}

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

export async function createNoteResponse(request: Request, { db, userId, actor }: NoteWriter) {
  const body = await request.json().catch(() => null)
  const parsed = parseNoteWrite(createNoteSchema, body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'NOTE_VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    if (actor) await requireUnmeteredAgentWrite(userId, actor.keyId)
    // ORG-009: a writeup must link to an event the caller can see; on an
    // organization calendar it defaults to that organization (ORG-007 tag).
    const input = hasLinks(parsed.data)
      ? { ...parsed.data, ...(await prepareNoteLinks(db, userId, parsed.data, { defaultOrganizationFromEvent: true })) }
      : parsed.data
    const result = await createCanonicalNote({ db: db, userId: userId, input })
    return NextResponse.json({ success: true, note: noteForApi(result.note), idempotent: result.idempotent }, { status: result.idempotent ? 200 : 201 })
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    const sharing = sharingErrorResponse(error)
    if (sharing) return sharing
    const usageLimit = weeklyUsageLimitFromError(error)
    if (usageLimit) {
      return NextResponse.json(weeklyUsageLimitPayload(usageLimit), { status: 429 })
    }
    const known = serviceErrorResponse(error)
    if (known) return known
    console.error('[notes.create.error]', { error: error instanceof Error ? error.message : String(error), userId: userId })
    return NextResponse.json({ error: 'Could not create note', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}

export async function patchNoteResponse(request: Request, { db, userId, actor, noteId, sharingDb }: NoteWriter & { noteId: string }) {
  const body = await request.json().catch(() => null)
  const parsed = parseNoteWrite(patchNoteSchema, body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'Validation failed', code: 'NOTE_VALIDATION_FAILED', details: parsed.error.flatten() }, { status: 400 })
  }

  try {
    if (actor) await requireUnmeteredAgentWrite(userId, actor.keyId)
    if (hasLinks(parsed.data)) await prepareNoteLinks(db, userId, parsed.data)
    let result: Awaited<ReturnType<typeof patchCanonicalNote>>
    try {
      result = await patchCanonicalNote({
        db: db,
        userId: userId,
        noteId: noteId,
        input: parsed.data,
      })
    } catch (error) {
      // Not the author's note: an 'edit' share may still allow the change.
      if (!sharingDb || !(error instanceof NotesServiceError) || error.code !== 'NOTE_NOT_FOUND') throw error
      result = await patchSharedNote(typeof sharingDb === 'function' ? sharingDb() : sharingDb, userId, noteId, parsed.data)
    }
    return NextResponse.json(
      { success: true, note: noteForApi(result.note), idempotent: result.idempotent },
      { headers: { ETag: `"note-${result.note.version}"` } },
    )
  } catch (error) {
    if (error instanceof CreditError) return error.response()
    const sharing = sharingErrorResponse(error)
    if (sharing) return sharing
    const known = serviceErrorResponse(error)
    if (known) return known
    console.error('[notes.patch.error]', { error: error instanceof Error ? error.message : String(error), userId: userId, noteId: noteId })
    return NextResponse.json({ error: 'Could not save note', code: 'NOTE_STORAGE_FAILED' }, { status: 500 })
  }
}

