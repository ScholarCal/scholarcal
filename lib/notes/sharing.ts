import { z } from 'zod'
import { getAccessibleEventForUser } from '@/lib/sharedCalendars/access'
import {
  assertCanTagOrganization,
  isAcceptedOrganizationMember,
  listMemberOrganizationIds,
} from './orgTags'
import type { PatchNoteInput } from './schema'
import { NotesServiceError, patchCanonicalNote, type NoteRow } from './service'

/**
 * Note sharing (ORG-007) and event writeups (ORG-009).
 *
 * Who may do what with a note:
 *   - author: everything (edit, delete, share, retag);
 *   - a note_shares row with permission 'edit': read + change title/content;
 *   - a note_shares row with permission 'view', or accepted membership of the
 *     note's organization: read only.
 *
 * RLS lets shared readers SELECT, but there is no UPDATE/INSERT policy for
 * anyone but the author, so writes run on the service-role client. Every
 * query here therefore filters by the caller and checks access explicitly.
 */

export type NoteAccessRole = 'author' | 'edit' | 'view'
export type NoteAccessVia = 'author' | 'share' | 'organization'

export type NoteAccess = {
  role: NoteAccessRole
  via: NoteAccessVia
  can_edit: boolean
  can_share: boolean
}

export type NoteAuthor = { id: string; name: string }

export type NoteSharingErrorCode =
  | 'NOTE_NOT_FOUND'
  | 'NOTE_FORBIDDEN'
  | 'EVENT_NOT_ACCESSIBLE'
  | 'NOTE_SHARE_INVALID'
  | 'NOTE_SHARE_STORAGE_FAILED'

export class NoteSharingError extends Error {
  constructor(public readonly code: NoteSharingErrorCode, message: string, public readonly status: number) {
    super(message)
    this.name = 'NoteSharingError'
  }
}

const SHARED_NOTE_SELECT = 'id,user_id,title,content_json,content_markdown,plain_text,excerpt,schema_version,version,last_mutation_id,course_id,course_name,meeting_id,organization_id,linked_event_id,tags,source_provider,source_external_id,source_metadata,occurred_at,is_pinned,archived_at,deleted_at,created_at,updated_at'
const SHARED_LIST_SELECT = 'id,user_id,title,excerpt,schema_version,version,course_id,course_name,meeting_id,organization_id,linked_event_id,tags,source_provider,occurred_at,sort_at,is_pinned,archived_at,created_at,updated_at'
const SHARE_SELECT = 'id,note_id,shared_with_user_id,permission,shared_by,created_at'
const SHARED_FETCH_CAP = 500

export const MAX_SHARE_RECIPIENTS = 50

function storage(message: string): never {
  throw new NoteSharingError('NOTE_SHARE_STORAGE_FAILED', message, 500)
}

// ---------------------------------------------------------------------------
// People

type AuthUser = { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null }

/** Reads an auth user through the admin API on the client given; null when absent. */
async function lookupAuthUser(db: any, userId: string): Promise<AuthUser | null> {
  try {
    const { data } = await db.auth.admin.getUserById(userId)
    const user = data?.user as AuthUser | null | undefined
    return user && user.id === userId ? user : null
  } catch {
    return null
  }
}

export function displayName(user: AuthUser | null, fallback = 'A ScholarCal user'): string {
  const fullName = user?.user_metadata?.full_name
  if (typeof fullName === 'string' && fullName.trim()) return fullName.trim().slice(0, 120)
  const email = user?.email
  if (typeof email === 'string' && email.includes('@')) return email.split('@')[0].slice(0, 120)
  return fallback
}

export async function loadAuthors(db: any, userIds: string[]): Promise<Map<string, NoteAuthor>> {
  const unique = [...new Set(userIds.filter(Boolean))]
  const users = await Promise.all(unique.map(async (id) => [id, await lookupAuthUser(db, id)] as const))
  return new Map(users.map(([id, user]) => [id, { id, name: displayName(user) }]))
}

// ---------------------------------------------------------------------------
// Access

async function hasShare(db: any, userId: string, noteId: string): Promise<{ permission: 'view' | 'edit' } | null> {
  const { data, error } = await db
    .from('note_shares')
    .select('permission')
    .eq('note_id', noteId)
    .eq('shared_with_user_id', userId)
    .maybeSingle()
  if (error) storage('Could not check note access')
  return (data as { permission: 'view' | 'edit' } | null) ?? null
}

export function accessFor(role: NoteAccessRole, via: NoteAccessVia): NoteAccess {
  return { role, via, can_edit: role !== 'view', can_share: role === 'author' }
}

/** The caller's access to a live note, or null when they cannot read it. */
export async function resolveNoteAccess(db: any, userId: string, noteId: string): Promise<{ note: NoteRow; access: NoteAccess } | null> {
  const { data, error } = await db
    .from('notes')
    .select(SHARED_NOTE_SELECT)
    .eq('id', noteId)
    .is('deleted_at', null)
    .maybeSingle()
  if (error) storage('Could not load the note')
  const note = data as NoteRow | null
  if (!note) return null
  if (note.user_id === userId) return { note, access: accessFor('author', 'author') }
  const share = await hasShare(db, userId, noteId)
  if (share) return { note, access: accessFor(share.permission === 'edit' ? 'edit' : 'view', 'share') }
  if (note.organization_id && await isAcceptedOrganizationMember(db, userId, note.organization_id)) {
    return { note, access: accessFor('view', 'organization') }
  }
  return null
}

/** A note someone else wrote that the caller may read, with the author's name. 404 otherwise. */
export async function getReadableNote(db: any, userId: string, noteId: string) {
  const resolved = await resolveNoteAccess(db, userId, noteId)
  if (!resolved) throw new NoteSharingError('NOTE_NOT_FOUND', 'Note not found', 404)
  const authors = await loadAuthors(db, [resolved.note.user_id])
  return { note: resolved.note, access: resolved.access, author: authors.get(resolved.note.user_id) ?? null }
}

/** For author-only actions: 404 when the caller cannot see the note, 403 when they can but are not its author. */
async function requireAuthor(db: any, userId: string, noteId: string): Promise<NoteRow> {
  const resolved = await resolveNoteAccess(db, userId, noteId)
  if (!resolved) throw new NoteSharingError('NOTE_NOT_FOUND', 'Note not found', 404)
  if (resolved.access.role !== 'author') {
    throw new NoteSharingError('NOTE_FORBIDDEN', 'Only the note\'s author can do this', 403)
  }
  return resolved.note
}

/** Throws 403 when the caller can read but not delete (only the author deletes). */
export async function assertCanDelete(db: any, userId: string, noteId: string): Promise<void> {
  await requireAuthor(db, userId, noteId)
}

// ---------------------------------------------------------------------------
// Shared edits

/** Fields a shared editor may change. Anything else must be absent or unchanged. */
const SHARED_EDITABLE = new Set(['title', 'content_json'])
const GUARDED_FIELDS = ['course_id', 'course_name', 'meeting_id', 'organization_id', 'linked_event_id', 'tags', 'occurred_at', 'is_pinned', 'archived_at'] as const

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a ?? []) === JSON.stringify(b ?? [])
  if (typeof a === 'string' && typeof b === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(a) && /^\d{4}-\d{2}-\d{2}T/.test(b)) {
    return new Date(a).getTime() === new Date(b).getTime()
  }
  return (a ?? null) === (b ?? null)
}

/**
 * A non-author's update. Needs an 'edit' share; changes only the title and
 * content (an autosave that resends unchanged pin/tags/course still saves),
 * and keeps the note's version / optimistic-concurrency rules by running the
 * author-scoped update with the author's id.
 */
export async function patchSharedNote(db: any, userId: string, noteId: string, input: PatchNoteInput) {
  const resolved = await resolveNoteAccess(db, userId, noteId)
  if (!resolved) throw new NotesServiceError('NOTE_NOT_FOUND', 'Note not found')
  if (resolved.access.role === 'author') {
    return patchCanonicalNote({ db, userId, noteId, input })
  }
  if (resolved.access.role !== 'edit') {
    throw new NoteSharingError('NOTE_FORBIDDEN', 'This note was shared with you as view-only', 403)
  }
  const record = input as Record<string, unknown>
  for (const field of GUARDED_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(record, field) && !sameValue(record[field], (resolved.note as Record<string, unknown>)[field])) {
      throw new NoteSharingError('NOTE_FORBIDDEN', 'Only the author can change this note\'s details; you can edit its title and text', 403)
    }
  }
  const sanitized: Record<string, unknown> = { expected_version: input.expected_version }
  if (input.client_mutation_id) sanitized.client_mutation_id = input.client_mutation_id
  for (const field of SHARED_EDITABLE) {
    if (Object.prototype.hasOwnProperty.call(record, field)) sanitized[field] = record[field]
  }
  return patchCanonicalNote({
    db,
    userId: resolved.note.user_id,
    noteId,
    input: sanitized as PatchNoteInput,
  })
}

// ---------------------------------------------------------------------------
// Shares

const recipientFields = {
  /** Any of: a ScholarCal user id, an email, or a saved contact's name. */
  recipient: z.string().trim().min(1).max(320).optional(),
  user_id: z.string().uuid().optional(),
  email: z.string().trim().email().max(320).optional(),
  contact_name: z.string().trim().min(1).max(200).optional(),
  permission: z.enum(['view', 'edit']).optional(),
}

export const shareRecipientSchema = z.object(recipientFields).strict().refine(
  (value) => [value.recipient, value.user_id, value.email, value.contact_name].filter(Boolean).length === 1,
  { message: 'Give exactly one of recipient, user_id, email or contact_name' },
)

/**
 * POST body: `{ recipients: [...], permission? }` (up to 50; `permission` is
 * the default for entries that omit theirs) or a single recipient's fields.
 */
export const shareNoteBodySchema = z.union([
  z.object({
    recipients: z.array(shareRecipientSchema).min(1).max(MAX_SHARE_RECIPIENTS),
    permission: z.enum(['view', 'edit']).optional(),
  }).strict(),
  shareRecipientSchema,
]).transform((body) => {
  if ('recipients' in body && Array.isArray(body.recipients)) {
    return body.recipients.map((entry) => ({ ...entry, permission: entry.permission ?? body.permission ?? 'view' }))
  }
  const single = body as z.infer<typeof shareRecipientSchema>
  return [{ ...single, permission: single.permission ?? 'view' }]
})

export type ShareRecipientInput = z.output<typeof shareNoteBodySchema>[number]

export type ShareResultStatus = 'shared' | 'updated' | 'already_shared' | 'not_found' | 'ambiguous' | 'self'

export type ShareResult = {
  recipient: string
  status: ShareResultStatus
  user_id?: string
  name?: string
  permission?: 'view' | 'edit'
  share_id?: string
  message?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Resolved = { ok: true; user: AuthUser } | { ok: false; status: 'not_found' | 'ambiguous'; message: string }

async function userIdByEmail(db: any, email: string): Promise<string | null> {
  const { data, error } = await db.rpc('get_supabase_user_id_by_email', { p_email: email.trim().toLowerCase() })
  if (error || typeof data !== 'string' || !data) return null
  return data
}

/** Resolves to an existing ScholarCal account; never invites or emails anyone. */
async function resolveRecipient(db: any, ownerId: string, entry: ShareRecipientInput): Promise<Resolved> {
  const raw = entry.recipient
  const userId = entry.user_id ?? (raw && UUID.test(raw) ? raw : undefined)
  const email = entry.email ?? (!userId && raw && raw.includes('@') ? raw : undefined)
  const contactName = entry.contact_name ?? (!userId && !email ? raw : undefined)

  if (userId) {
    const user = await lookupAuthUser(db, userId)
    return user ? { ok: true, user } : { ok: false, status: 'not_found', message: 'No ScholarCal account has this id' }
  }
  if (email) {
    const id = await userIdByEmail(db, email)
    const user = id ? await lookupAuthUser(db, id) : null
    return user ? { ok: true, user } : { ok: false, status: 'not_found', message: `${email} is not a ScholarCal account` }
  }
  const name = String(contactName ?? '').trim()
  const { data, error } = await db
    .from('contacts')
    .select('id,name,email')
    .eq('user_id', ownerId)
    .ilike('name', `%${name.replace(/[%_]/g, '')}%`)
    .limit(5)
  if (error) storage('Could not look up contacts')
  const matches = (data ?? []) as Array<{ name: string; email: string | null }>
  const exact = matches.filter((contact) => contact.name.trim().toLowerCase() === name.toLowerCase())
  const pick = exact.length === 1 ? exact : matches
  if (pick.length === 0) return { ok: false, status: 'not_found', message: `No saved contact named "${name}"` }
  if (pick.length > 1) return { ok: false, status: 'ambiguous', message: `More than one contact matches "${name}"; use their email` }
  if (!pick[0].email) return { ok: false, status: 'not_found', message: `Contact "${pick[0].name}" has no email saved` }
  const id = await userIdByEmail(db, pick[0].email)
  const user = id ? await lookupAuthUser(db, id) : null
  return user ? { ok: true, user } : { ok: false, status: 'not_found', message: `${pick[0].name} is not on ScholarCal` }
}

function recipientLabel(entry: ShareRecipientInput): string {
  return entry.recipient ?? entry.user_id ?? entry.email ?? entry.contact_name ?? ''
}

export type NoteShareNotice = {
  recipientId: string
  noteId: string
  shareId: string
  noteTitle: string
  sharedByName: string
  permission: 'view' | 'edit'
}

/** In-app + push only (never email or SMS). Idempotent per share row. */
export async function enqueueNoteShareNotice(db: any, notice: NoteShareNotice): Promise<void> {
  const title = `${notice.sharedByName} shared a note with you`.slice(0, 300)
  const body = `“${(notice.noteTitle || 'Untitled note').slice(0, 160)}”${notice.permission === 'edit' ? ' · you can edit it' : ''}`
  const payload = {
    kind: 'note_shared',
    note_id: notice.noteId,
    url: `/notes/${notice.noteId}`,
    deep_link: `scholarcal://notes/${notice.noteId}`,
  }
  const now = new Date().toISOString()
  const rows = (['in_app', 'push'] as const).map((channel) => ({
    user_id: notice.recipientId,
    entity_type: 'note',
    entity_id: notice.noteId,
    channel,
    title,
    body,
    payload,
    scheduled_for: now,
    status: 'pending',
    idempotency_key: `note-share:${notice.shareId}:${channel}`,
  }))
  const { error } = await db.from('notification_queue').upsert(rows, { onConflict: 'idempotency_key', ignoreDuplicates: true })
  if (error) throw new Error(`Failed to enqueue note share notice: ${error.message}`)
}

export type ShareNoteOptions = {
  /** Injection seam for tests; defaults to the notification_queue writer. */
  notify?: (db: any, notice: NoteShareNotice) => Promise<void>
}

/**
 * Share the caller's note with up to 50 people at once. Each recipient gets
 * its own result; one name that does not resolve never fails the batch.
 * Re-sharing with the same permission is a no-op ('already_shared'); a new
 * permission updates the share without a second notice.
 */
export async function shareNote(
  db: any,
  actorId: string,
  noteId: string,
  recipients: ShareRecipientInput[],
  options: ShareNoteOptions = {},
): Promise<{ results: ShareResult[] }> {
  if (recipients.length === 0 || recipients.length > MAX_SHARE_RECIPIENTS) {
    throw new NoteSharingError('NOTE_SHARE_INVALID', `Share with 1 to ${MAX_SHARE_RECIPIENTS} people at a time`, 400)
  }
  const note = await requireAuthor(db, actorId, noteId)
  const notify = options.notify ?? enqueueNoteShareNotice

  const { data: existingRows, error: existingError } = await db.from('note_shares').select(SHARE_SELECT).eq('note_id', noteId)
  if (existingError) storage('Could not load shares')
  const existing = new Map(((existingRows ?? []) as Array<{ id: string; shared_with_user_id: string; permission: 'view' | 'edit' }>)
    .map((row) => [row.shared_with_user_id, row]))

  let sharedByName: string | null = null
  const results: ShareResult[] = []
  for (const entry of recipients) {
    const label = recipientLabel(entry)
    const resolved = await resolveRecipient(db, actorId, entry)
    if (!resolved.ok) {
      results.push({ recipient: label, status: resolved.status, message: resolved.message })
      continue
    }
    const user = resolved.user
    const name = displayName(user)
    if (user.id === actorId) {
      results.push({ recipient: label, status: 'self', user_id: user.id, name, message: 'You are the author of this note' })
      continue
    }
    const permission = entry.permission
    const current = existing.get(user.id)
    if (current && current.permission === permission) {
      results.push({ recipient: label, status: 'already_shared', user_id: user.id, name, permission, share_id: current.id })
      continue
    }
    if (current) {
      const { error } = await db
        .from('note_shares')
        .update({ permission })
        .eq('id', current.id)
        .eq('note_id', noteId)
      if (error) storage('Could not update the share')
      current.permission = permission
      results.push({ recipient: label, status: 'updated', user_id: user.id, name, permission, share_id: current.id })
      continue
    }
    const { data: inserted, error } = await db
      .from('note_shares')
      .insert({ note_id: noteId, shared_with_user_id: user.id, permission, shared_by: actorId })
      .select(SHARE_SELECT)
      .single()
    if (error) {
      if (String(error.code) === '23505') {
        results.push({ recipient: label, status: 'already_shared', user_id: user.id, name, permission })
        continue
      }
      storage('Could not share the note')
    }
    const share = inserted as { id: string; permission: 'view' | 'edit' }
    existing.set(user.id, { id: share.id, shared_with_user_id: user.id, permission })
    sharedByName ??= displayName(await lookupAuthUser(db, actorId), 'Someone')
    try {
      await notify(db, { recipientId: user.id, noteId, shareId: share.id, noteTitle: note.title, sharedByName, permission })
    } catch (cause) {
      // The share stands; a lost notice must not undo it.
      console.warn('[notes.share.notify_failed]', { noteId, error: cause instanceof Error ? cause.message : String(cause) })
    }
    results.push({ recipient: label, status: 'shared', user_id: user.id, name, permission, share_id: share.id })
  }
  return { results }
}

export async function listNoteShares(db: any, actorId: string, noteId: string) {
  await requireAuthor(db, actorId, noteId)
  const { data, error } = await db
    .from('note_shares')
    .select(SHARE_SELECT)
    .eq('note_id', noteId)
    .order('created_at', { ascending: true })
  if (error) storage('Could not load shares')
  const rows = (data ?? []) as Array<{ id: string; shared_with_user_id: string; permission: 'view' | 'edit'; created_at: string }>
  const people = await Promise.all(rows.map((row) => lookupAuthUser(db, row.shared_with_user_id)))
  return rows.map((row, index) => ({
    id: row.id,
    shared_with_user_id: row.shared_with_user_id,
    permission: row.permission,
    created_at: row.created_at,
    name: displayName(people[index]),
    email: people[index]?.email ?? null,
  }))
}

export async function revokeNoteShare(db: any, actorId: string, noteId: string, sharedWithUserId: string) {
  await requireAuthor(db, actorId, noteId)
  const { data, error } = await db
    .from('note_shares')
    .delete()
    .eq('note_id', noteId)
    .eq('shared_with_user_id', sharedWithUserId)
    .select('id')
  if (error) storage('Could not remove the share')
  return { revoked: Array.isArray(data) && data.length > 0 }
}

/** Retag (or clear) the organization without bumping the note's version (the editor keeps autosaving). */
export async function setNoteOrganization(db: any, actorId: string, noteId: string, organizationId: string | null) {
  await requireAuthor(db, actorId, noteId)
  await assertCanTagOrganization(db, actorId, organizationId)
  const { data, error } = await db
    .from('notes')
    .update({ organization_id: organizationId })
    .eq('id', noteId)
    .eq('user_id', actorId)
    .is('deleted_at', null)
    .select('id,organization_id,version')
    .maybeSingle()
  if (error) storage('Could not tag the note')
  if (!data) throw new NoteSharingError('NOTE_NOT_FOUND', 'Note not found', 404)
  return data as { id: string; organization_id: string | null; version: number }
}

// ---------------------------------------------------------------------------
// Lists

export type SharedListItem = Record<string, unknown> & {
  id: string
  user_id: string
  archived_at?: string | null
  access: NoteAccess
  author: NoteAuthor | null
  shared: boolean
}

function sortTime(row: Record<string, unknown>): number {
  const value = (row.sort_at ?? row.occurred_at ?? row.updated_at) as string | undefined
  const time = value ? new Date(value).getTime() : 0
  return Number.isNaN(time) ? 0 : time
}

async function decorate(db: any, userId: string, rows: Array<Record<string, any>>, shareByNote: Map<string, 'view' | 'edit'>): Promise<SharedListItem[]> {
  const authors = await loadAuthors(db, rows.filter((row) => row.user_id !== userId).map((row) => row.user_id))
  return rows.map((row) => {
    const own = row.user_id === userId
    const permission = shareByNote.get(row.id)
    const access = own
      ? accessFor('author', 'author')
      : permission ? accessFor(permission === 'edit' ? 'edit' : 'view', 'share') : accessFor('view', 'organization')
    return {
      ...row,
      access,
      author: own ? null : authors.get(row.user_id) ?? null,
      shared: !own,
    } as SharedListItem
  })
}

async function mySharesFor(db: any, userId: string, noteIds?: string[]): Promise<Map<string, 'view' | 'edit'>> {
  let query = db.from('note_shares').select('note_id,permission').eq('shared_with_user_id', userId)
  if (noteIds) query = query.in('note_id', noteIds)
  const { data, error } = await query.limit(SHARED_FETCH_CAP)
  if (error) storage('Could not load shared notes')
  return new Map(((data ?? []) as Array<{ note_id: string; permission: 'view' | 'edit' }>).map((row) => [row.note_id, row.permission]))
}

type ListPaging = { page: number; limit: number; include_archived?: boolean }

/** "Shared with me": notes others shared directly, plus other members' notes in the caller's organizations. */
export async function listSharedWithMe(db: any, userId: string, query: ListPaging) {
  const shares = await mySharesFor(db, userId)
  const orgIds = await listMemberOrganizationIds(db, userId)
  const rows = new Map<string, Record<string, any>>()
  const collect = async (build: (base: any) => any) => {
    let base = db.from('notes').select(SHARED_LIST_SELECT).neq('user_id', userId).is('deleted_at', null)
    if (!query.include_archived) base = base.is('archived_at', null)
    const { data, error } = await build(base).limit(SHARED_FETCH_CAP)
    if (error) storage('Could not load shared notes')
    for (const row of (data ?? []) as Array<Record<string, any>>) rows.set(row.id, row)
  }
  if (shares.size) await collect((base) => base.in('id', [...shares.keys()]))
  if (orgIds.length) await collect((base) => base.in('organization_id', orgIds))
  const sorted = [...rows.values()].sort((a, b) => sortTime(b) - sortTime(a))
  const offset = (query.page - 1) * query.limit
  const notes = await decorate(db, userId, sorted.slice(offset, offset + query.limit), shares)
  return { notes, count: sorted.length, page: query.page, limit: query.limit }
}

/** Every live note tagged with an organization the caller is an accepted member of (theirs and other members'). */
export async function listOrganizationNotes(db: any, userId: string, organizationId: string, query: ListPaging) {
  if (!(await isAcceptedOrganizationMember(db, userId, organizationId))) {
    throw new NoteSharingError('NOTE_FORBIDDEN', 'You are not a member of this organization', 403)
  }
  const offset = (query.page - 1) * query.limit
  let builder = db
    .from('notes')
    .select(SHARED_LIST_SELECT, { count: 'exact' })
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
  if (!query.include_archived) builder = builder.is('archived_at', null)
  const { data, error, count } = await builder
    .order('sort_at', { ascending: false })
    .range(offset, offset + query.limit - 1)
  if (error) storage('Could not load organization notes')
  const rows = (data ?? []) as Array<Record<string, any>>
  const shares = await mySharesFor(db, userId, rows.map((row) => row.id))
  const notes = await decorate(db, userId, rows, shares)
  return { notes, count: typeof count === 'number' ? count : null, page: query.page, limit: query.limit }
}

// ---------------------------------------------------------------------------
// Event writeups (ORG-009)

export type EventAccessReader = (db: any, userId: string, eventId: string) => Promise<{
  event: { id: string; shared_calendar_id?: string | null } | null
  canRead: boolean
}>

/**
 * Validates organization_id / linked_event_id on a note write by the caller:
 * the event must be one the caller can see, the organization one they belong
 * to. On create, a note linked to an organization-calendar event defaults to
 * that organization.
 */
export async function prepareNoteLinks(
  db: any,
  userId: string,
  input: { organization_id?: string | null; linked_event_id?: string | null },
  options: { defaultOrganizationFromEvent?: boolean; eventAccess?: EventAccessReader } = {},
): Promise<{ organization_id?: string | null; linked_event_id?: string | null }> {
  const out: { organization_id?: string | null; linked_event_id?: string | null } = {}
  if (input.linked_event_id !== undefined) out.linked_event_id = input.linked_event_id
  if (input.organization_id !== undefined) out.organization_id = input.organization_id

  if (input.linked_event_id) {
    const reader = options.eventAccess ?? (getAccessibleEventForUser as EventAccessReader)
    const access = await reader(db, userId, input.linked_event_id)
    if (!access.canRead || !access.event) {
      throw new NoteSharingError('EVENT_NOT_ACCESSIBLE', 'Event not found', 404)
    }
    const calendarId = access.event.shared_calendar_id
    if (options.defaultOrganizationFromEvent && input.organization_id === undefined && calendarId) {
      const { data, error } = await db.from('shared_calendars').select('organization_id').eq('id', calendarId).maybeSingle()
      if (error) storage('Could not read the event\'s calendar')
      const organizationId = (data as { organization_id?: string | null } | null)?.organization_id ?? null
      if (organizationId && await isAcceptedOrganizationMember(db, userId, organizationId)) {
        out.organization_id = organizationId
      }
    }
  }
  if (out.organization_id) await assertCanTagOrganization(db, userId, out.organization_id)
  return out
}

/** Notes linked to an event that the caller can read (own, shared with them, or their organization's). */
export async function listEventLinkedNotes(
  db: any,
  userId: string,
  eventId: string,
  options: { eventAccess?: EventAccessReader } = {},
) {
  const reader = options.eventAccess ?? (getAccessibleEventForUser as EventAccessReader)
  const access = await reader(db, userId, eventId)
  if (!access.canRead || !access.event) throw new NoteSharingError('EVENT_NOT_ACCESSIBLE', 'Event not found', 404)
  const { data, error } = await db
    .from('notes')
    .select(SHARED_LIST_SELECT)
    .eq('linked_event_id', eventId)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .limit(100)
  if (error) storage('Could not load linked notes')
  const rows = (data ?? []) as Array<Record<string, any>>
  const others = rows.filter((row) => row.user_id !== userId)
  const shares = others.length ? await mySharesFor(db, userId, others.map((row) => row.id)) : new Map<string, 'view' | 'edit'>()
  const orgIds = new Set(others.some((row) => row.organization_id) ? await listMemberOrganizationIds(db, userId) : [])
  const readable = rows.filter((row) => row.user_id === userId
    || shares.has(row.id)
    || (row.organization_id && orgIds.has(row.organization_id)))
  return decorate(db, userId, readable, shares)
}
