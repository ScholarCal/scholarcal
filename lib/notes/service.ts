import {
  EMPTY_NOTE_DOCUMENT,
  NOTE_DOCUMENT_SCHEMA_VERSION,
  normalizeNoteDocument,
  noteDocumentToMarkdown,
  noteDocumentToPlainText,
  type NoteDocument,
} from './document'
import type {
  CheckpointNoteInput,
  CreateNoteInput,
  ListNotesQuery,
  ListRevisionsQuery,
  PatchNoteInput,
} from './schema'
import { weeklyUsageLimitFromError } from '@/lib/billing/weeklyEntitlements'

export type NoteRow = {
  id: string
  user_id: string
  title: string
  content_json: NoteDocument
  content_markdown: string | null
  plain_text: string
  excerpt: string
  schema_version: number
  version: number
  last_mutation_id: string | null
  course_id: string | null
  course_name: string | null
  meeting_id: string | null
  /** ORG-007: organization tag (members read it). */
  organization_id?: string | null
  /** ORG-009: the calendar event this note is a writeup for. */
  linked_event_id?: string | null
  tags: string[]
  source_provider: string
  source_external_id: string | null
  source_metadata: Record<string, unknown>
  occurred_at: string | null
  is_pinned: boolean
  archived_at: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type NoteRevisionRow = {
  id: string
  note_id: string
  user_id: string
  version: number
  title: string
  content_json: NoteDocument
  content_markdown: string | null
  plain_text: string
  schema_version: number
  reason: string
  created_at: string
}

export type NotesServiceErrorCode =
  | 'NOTE_NOT_FOUND'
  | 'NOTE_VERSION_CONFLICT'
  | 'NOTE_PARENT_INVALID'
  | 'NOTE_DUPLICATE_SOURCE'
  | 'NOTE_MUTATION_REUSED'
  | 'NOTE_STORAGE_FAILED'

export class NotesServiceError extends Error {
  constructor(public readonly code: NotesServiceErrorCode, message: string) {
    super(message)
    this.name = 'NotesServiceError'
  }
}

const FULL_NOTE_SELECT = 'id,user_id,title,content_json,content_markdown,plain_text,excerpt,schema_version,version,last_mutation_id,course_id,course_name,meeting_id,organization_id,linked_event_id,tags,source_provider,source_external_id,source_metadata,occurred_at,is_pinned,archived_at,deleted_at,created_at,updated_at'
const NOTE_LIST_SELECT = 'id,title,excerpt,schema_version,version,course_id,course_name,meeting_id,organization_id,linked_event_id,tags,source_provider,source_external_id,source_metadata,occurred_at,sort_at,is_pinned,archived_at,created_at,updated_at'
const REVISION_FULL_SELECT = 'id,note_id,user_id,version,title,content_json,content_markdown,plain_text,schema_version,reason,created_at'
const REVISION_LIST_SELECT = 'id,note_id,version,title,schema_version,reason,created_at'

function databaseErrorCode(error: unknown): string | null {
  return error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : null
}

function storageFailure(operation: string, error?: unknown): never {
  const usageLimit = weeklyUsageLimitFromError(error)
  if (usageLimit) throw usageLimit
  const code = databaseErrorCode(error)
  if (code === '23503' || code === 'P0001') {
    throw new NotesServiceError('NOTE_PARENT_INVALID', 'The linked course or meeting is unavailable')
  }
  if (code === '23505') {
    throw new NotesServiceError('NOTE_DUPLICATE_SOURCE', 'This imported note already exists')
  }
  throw new NotesServiceError('NOTE_STORAGE_FAILED', `Could not ${operation}`)
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

async function findByMutation(db: any, userId: string, mutationId: string): Promise<NoteRow | null> {
  const { data, error } = await db
    .from('notes')
    .select(FULL_NOTE_SELECT)
    .eq('user_id', userId)
    .eq('last_mutation_id', mutationId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) storageFailure('verify the note mutation', error)
  return (data as NoteRow | null) ?? null
}

export async function findByExternalSource(
  db: any,
  userId: string,
  provider: string,
  externalId: string,
): Promise<NoteRow | null> {
  const { data, error } = await db
    .from('notes')
    .select(FULL_NOTE_SELECT)
    .eq('user_id', userId)
    .eq('source_provider', provider)
    .eq('source_external_id', externalId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) storageFailure('verify the imported note', error)
  return (data as NoteRow | null) ?? null
}

export type CreateCanonicalNoteOptions = {
  contentMarkdownOverride?: string | null
}

export async function createCanonicalNote({
  db,
  userId,
  input,
  options = {},
}: {
  db: any
  userId: string
  input: CreateNoteInput
  options?: CreateCanonicalNoteOptions
}): Promise<{ note: NoteRow; idempotent: boolean }> {
  const content = normalizeNoteDocument(input.content_json ?? EMPTY_NOTE_DOCUMENT)
  const plainText = noteDocumentToPlainText(content)
  const contentMarkdown = options.contentMarkdownOverride === undefined
    ? noteDocumentToMarkdown(content)
    : options.contentMarkdownOverride

  const row: Record<string, unknown> = {
    user_id: userId,
    title: input.title,
    content_json: content,
    content_markdown: contentMarkdown || null,
    plain_text: plainText,
    schema_version: NOTE_DOCUMENT_SCHEMA_VERSION,
    version: 1,
    last_mutation_id: input.client_mutation_id ?? null,
    course_id: input.course_id ?? null,
    course_name: input.course_name ?? null,
    meeting_id: input.meeting_id ?? null,
    tags: input.tags,
    source_provider: input.source_provider,
    source_external_id: input.source_external_id ?? null,
    source_metadata: input.source_metadata,
    occurred_at: input.occurred_at ?? null,
    is_pinned: input.is_pinned,
  }
  // Only written when given, so callers that never link anything keep the
  // exact insert they always sent.
  if (input.organization_id !== undefined) row.organization_id = input.organization_id
  if (input.linked_event_id !== undefined) row.linked_event_id = input.linked_event_id

  const { data, error } = await db
    .from('notes')
    .insert(row)
    .select(FULL_NOTE_SELECT)
    .single()

  if (!error && data) return { note: data as NoteRow, idempotent: false }

  if (databaseErrorCode(error) === '23505') {
    if (input.client_mutation_id) {
      const existing = await findByMutation(db, userId, input.client_mutation_id)
      if (existing) return { note: existing, idempotent: true }
    }
    if (input.source_external_id) {
      const existing = await findByExternalSource(db, userId, input.source_provider, input.source_external_id)
      if (existing) return { note: existing, idempotent: true }
    }
  }

  storageFailure('create the note', error)
}

export async function listCanonicalNotes({
  db,
  userId,
  query,
}: {
  db: any
  userId: string
  query: ListNotesQuery
}): Promise<{ notes: Array<Omit<NoteRow, 'content_json' | 'content_markdown' | 'plain_text' | 'user_id' | 'last_mutation_id' | 'deleted_at'>>; count: number | null; page: number; limit: number }> {
  const offset = (query.page - 1) * query.limit
  let builder = db
    .from('notes')
    .select(NOTE_LIST_SELECT, { count: 'exact' })
    .eq('user_id', userId)
    .is('deleted_at', null)

  if (!query.include_archived) builder = builder.is('archived_at', null)
  if (query.course_id) builder = builder.eq('course_id', query.course_id)
  if (query.pinned !== undefined) builder = builder.eq('is_pinned', query.pinned)
  if (query.has_recording !== undefined) {
    builder = query.has_recording
      ? builder.not('meeting_id', 'is', null)
      : builder.is('meeting_id', null)
  }

  // Ordered by when the note is *about*, not when it was last touched.
  // `sort_at` is `coalesce(occurred_at, updated_at)`: a recording sits at its
  // recording time, a typed note at its last edit. Sorting purely on
  // `updated_at` put all 52 ported meetings in an arbitrary order, because the
  // backfill stamped them within the same second.
  const { data, error, count } = await builder
    .order('is_pinned', { ascending: false })
    .order('sort_at', { ascending: false })
    .range(offset, offset + query.limit - 1)

  if (error) storageFailure('load notes', error)
  return { notes: data ?? [], count: typeof count === 'number' ? count : null, page: query.page, limit: query.limit }
}

export function noteForApi<T extends { archived_at?: string | null }>(note: T): T & { archived: boolean } {
  return { ...note, archived: Boolean(note.archived_at) }
}

export async function getCanonicalNote({ db, userId, noteId }: { db: any; userId: string; noteId: string }): Promise<NoteRow> {
  const { data, error } = await db
    .from('notes')
    .select(FULL_NOTE_SELECT)
    .eq('id', noteId)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .maybeSingle()

  if (error) storageFailure('load the note', error)
  if (!data) throw new NotesServiceError('NOTE_NOT_FOUND', 'Note not found')
  return data as NoteRow
}

export async function findCanonicalNoteForMeeting({
  db,
  userId,
  meetingId,
}: {
  db: any
  userId: string
  meetingId: string
}): Promise<NoteRow | null> {
  const { data, error } = await db
    .from('notes')
    .select(FULL_NOTE_SELECT)
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) storageFailure('load the linked note', error)
  return (data as NoteRow | null) ?? null
}

export async function patchCanonicalNote({
  db,
  userId,
  noteId,
  input,
  sourceMetadata,
}: {
  db: any
  userId: string
  noteId: string
  input: PatchNoteInput
  sourceMetadata?: Record<string, unknown>
}): Promise<{ note: NoteRow; idempotent: boolean }> {
  const existing = await getCanonicalNote({ db, userId, noteId })
  if (input.client_mutation_id && existing.last_mutation_id === input.client_mutation_id) {
    return { note: existing, idempotent: true }
  }
  if (existing.version !== input.expected_version) {
    throw new NotesServiceError('NOTE_VERSION_CONFLICT', 'This note was updated somewhere else')
  }

  const update: Record<string, unknown> = {
    version: input.expected_version + 1,
    last_mutation_id: input.client_mutation_id ?? null,
    updated_at: new Date().toISOString(),
  }
  if (sourceMetadata) update.source_metadata = { ...existing.source_metadata, ...sourceMetadata }
  for (const field of ['title', 'course_id', 'course_name', 'meeting_id', 'organization_id', 'linked_event_id', 'tags', 'occurred_at', 'is_pinned', 'archived_at'] as const) {
    if (hasOwn(input, field)) update[field] = input[field]
  }
  if (hasOwn(input, 'content_json')) {
    const content = normalizeNoteDocument(input.content_json)
    update.content_json = content
    update.content_markdown = noteDocumentToMarkdown(content) || null
    update.plain_text = noteDocumentToPlainText(content)
    update.schema_version = NOTE_DOCUMENT_SCHEMA_VERSION
  }

  const { data, error } = await db
    .from('notes')
    .update(update)
    .eq('id', noteId)
    .eq('user_id', userId)
    .eq('version', input.expected_version)
    .is('deleted_at', null)
    .select(FULL_NOTE_SELECT)
    .maybeSingle()

  if (error) {
    if (databaseErrorCode(error) === '23505' && input.client_mutation_id) {
      const reused = await findByMutation(db, userId, input.client_mutation_id)
      if (reused?.id === noteId) return { note: reused, idempotent: true }
      if (reused) throw new NotesServiceError('NOTE_MUTATION_REUSED', 'This save identifier was already used')
    }
    storageFailure('save the note', error)
  }
  if (data) return { note: data as NoteRow, idempotent: false }

  const current = await getCanonicalNote({ db, userId, noteId })
  if (input.client_mutation_id && current.last_mutation_id === input.client_mutation_id) {
    return { note: current, idempotent: true }
  }
  throw new NotesServiceError('NOTE_VERSION_CONFLICT', 'This note was updated somewhere else')
}

export async function softDeleteCanonicalNote({
  db,
  userId,
  noteId,
}: {
  db: any
  userId: string
  noteId: string
}): Promise<{ id: string; deleted_at: string }> {
  const existing = await getCanonicalNote({ db, userId, noteId })
  const deletedAt = new Date().toISOString()
  const { data, error } = await db
    .from('notes')
    .update({ deleted_at: deletedAt, updated_at: deletedAt, version: existing.version + 1, last_mutation_id: null })
    .eq('id', noteId)
    .eq('user_id', userId)
    .eq('version', existing.version)
    .is('deleted_at', null)
    .select('id,deleted_at')
    .maybeSingle()

  if (error) storageFailure('delete the note', error)
  if (!data) throw new NotesServiceError('NOTE_VERSION_CONFLICT', 'This note was updated somewhere else')
  return data as { id: string; deleted_at: string }
}

export async function checkpointCanonicalNote({
  db,
  userId,
  noteId,
  input,
}: {
  db: any
  userId: string
  noteId: string
  input: CheckpointNoteInput
}): Promise<{ revision: NoteRevisionRow; created: boolean }> {
  const note = await getCanonicalNote({ db, userId, noteId })
  if (note.version !== input.expected_version) {
    throw new NotesServiceError('NOTE_VERSION_CONFLICT', 'This note was updated somewhere else')
  }

  const snapshot = {
    note_id: note.id,
    user_id: userId,
    version: note.version,
    title: note.title,
    content_json: note.content_json,
    content_markdown: note.content_markdown,
    plain_text: note.plain_text,
    schema_version: note.schema_version,
    reason: input.reason,
  }
  const { data, error } = await db
    .from('note_revisions')
    .insert(snapshot)
    .select(REVISION_FULL_SELECT)
    .single()

  if (!error && data) return { revision: data as NoteRevisionRow, created: true }
  if (databaseErrorCode(error) !== '23505') storageFailure('create the note checkpoint', error)

  const { data: existing, error: lookupError } = await db
    .from('note_revisions')
    .select(REVISION_FULL_SELECT)
    .eq('note_id', noteId)
    .eq('user_id', userId)
    .eq('version', note.version)
    .maybeSingle()
  if (lookupError) storageFailure('load the note checkpoint', lookupError)
  if (!existing) storageFailure('create the note checkpoint', error)
  return { revision: existing as NoteRevisionRow, created: false }
}

export async function listCanonicalNoteRevisions({
  db,
  userId,
  noteId,
  query,
}: {
  db: any
  userId: string
  noteId: string
  query: ListRevisionsQuery
}): Promise<{ revisions: NoteRevisionRow[] }> {
  await getCanonicalNote({ db, userId, noteId })
  let builder = db
    .from('note_revisions')
    .select(query.version ? REVISION_FULL_SELECT : REVISION_LIST_SELECT)
    .eq('note_id', noteId)
    .eq('user_id', userId)
  if (query.version) builder = builder.eq('version', query.version)

  const { data, error } = await builder.order('version', { ascending: false }).limit(query.version ? 1 : query.limit)
  if (error) storageFailure('load note checkpoints', error)
  return { revisions: data ?? [] }
}
