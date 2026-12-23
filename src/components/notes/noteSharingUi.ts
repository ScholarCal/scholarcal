/**
 * Pure helpers for the note sharing UI (ORG-007, ORG-011). Kept free of React
 * so the list URL, badges, recipient parsing and result summaries are tested
 * directly.
 */

export type NotesScope = { view: 'mine' | 'shared'; organizationId: string | null }

export const DEFAULT_NOTES_SCOPE: NotesScope = { view: 'mine', organizationId: null }

export type NoteAccessInfo = { role: 'author' | 'edit' | 'view'; via?: string; can_edit?: boolean; can_share?: boolean }

export type ShareContact = { id: string; name: string; email: string | null }

export type ShareRecipientRequest = { recipient: string; permission: 'view' | 'edit' }

export type ShareResultLike = { recipient: string; status: string; name?: string; message?: string }

export const MAX_SHARE_RECIPIENTS = 50

export function notesListUrl(scope: NotesScope, page: number, limit: number): string {
  const params = new URLSearchParams({ limit: String(limit), page: String(page) })
  if (scope.view === 'shared') params.set('view', 'shared')
  else if (scope.organizationId) params.set('organization_id', scope.organizationId)
  return `/api/notes?${params.toString()}`
}

/** "Shared by Fran · view only" for someone else's note; null for the caller's own. */
export function sharedBadgeLabel(note: { access?: NoteAccessInfo | null; author?: { name?: string } | null }): string | null {
  const access = note.access
  if (!access || access.role === 'author') return null
  const who = note.author?.name ? `Shared by ${note.author.name}` : 'Shared with you'
  return `${who} · ${access.role === 'edit' ? 'can edit' : 'view only'}`
}

export function isReadOnlyNote(note: { access?: NoteAccessInfo | null }): boolean {
  return Boolean(note.access && note.access.role === 'view')
}

export function isAuthorNote(note: { access?: NoteAccessInfo | null }): boolean {
  return !note.access || note.access.role === 'author'
}

/** Emails typed into the dialog: split on commas, spaces, semicolons or new lines; deduped, lowercase. */
export function parseEmailList(text: string): { emails: string[]; invalid: string[] } {
  const parts = text.split(/[\s,;]+/).map((part) => part.trim()).filter(Boolean)
  const emails: string[] = []
  const invalid: string[] = []
  for (const part of parts) {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(part)) {
      const email = part.toLowerCase()
      if (!emails.includes(email)) emails.push(email)
    } else {
      invalid.push(part)
    }
  }
  return { emails, invalid }
}

/**
 * One request for everyone chosen: selected saved contacts (by email when
 * saved, else by name) plus typed emails, deduped, at most 50.
 */
export function buildShareRecipients(
  contacts: ShareContact[],
  selectedContactIds: string[],
  typedEmails: string[],
  permission: 'view' | 'edit',
): ShareRecipientRequest[] {
  const seen = new Set<string>()
  const out: ShareRecipientRequest[] = []
  const add = (recipient: string) => {
    const key = recipient.trim().toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push({ recipient: recipient.trim(), permission })
  }
  for (const id of selectedContactIds) {
    const contact = contacts.find((candidate) => candidate.id === id)
    if (contact) add(contact.email ?? contact.name)
  }
  for (const email of typedEmails) add(email)
  return out.slice(0, MAX_SHARE_RECIPIENTS)
}

/** Short toast text: who got it, and who could not be found. */
export function summarizeShareResults(results: ShareResultLike[]): { title: string; detail: string | null } {
  const shared = results.filter((result) => result.status === 'shared' || result.status === 'updated')
  const already = results.filter((result) => result.status === 'already_shared')
  const missing = results.filter((result) => ['not_found', 'ambiguous'].includes(result.status))
  const title = shared.length
    ? `Shared with ${shared.length} ${shared.length === 1 ? 'person' : 'people'}`
    : already.length ? 'Already shared' : 'Not shared'
  const lines: string[] = []
  if (already.length && shared.length) lines.push(`Already had it: ${already.map((result) => result.name ?? result.recipient).join(', ')}`)
  if (missing.length) lines.push(`Not found on ScholarCal: ${missing.map((result) => result.recipient).join(', ')}`)
  return { title, detail: lines.length ? lines.join('. ') : null }
}

/** UI copy for meeting tags: tagging never shares the recording. */
export const MEETING_TAG_PRIVACY_COPY = 'Tagging only files this meeting under the organization. The recording, transcript and summary stay private to you.'
