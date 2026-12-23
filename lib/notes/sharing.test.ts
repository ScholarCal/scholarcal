import { describe, expect, it, vi } from 'vitest'
import { NotesFakeDb } from './testNotesDb'
import {
  getReadableNote,
  listEventLinkedNotes,
  listNoteShares,
  listOrganizationNotes,
  listSharedWithMe,
  patchSharedNote,
  prepareNoteLinks,
  revokeNoteShare,
  setNoteOrganization,
  shareNote,
  shareNoteBodySchema,
  type EventAccessReader,
} from './sharing'
import { NotesServiceError } from './service'
import { EMPTY_NOTE_DOCUMENT } from './document'

const ETHAN = '11111111-1111-4111-8111-111111111111'
const FRAN = '22222222-2222-4222-8222-222222222222'
const SAM = '33333333-3333-4333-8333-333333333333'
const PENDING = '44444444-4444-4444-8444-444444444444'
const ORG = 'a0000000-0000-4000-8000-000000000001'
const OTHER_ORG = 'a0000000-0000-4000-8000-000000000002'
const NOTE = 'b0000000-0000-4000-8000-000000000001'
const PRIVATE = 'b0000000-0000-4000-8000-000000000002'
const ORG_NOTE = 'b0000000-0000-4000-8000-000000000003'
const EVENT = 'c0000000-0000-4000-8000-000000000001'
const HIDDEN_EVENT = 'c0000000-0000-4000-8000-000000000002'
const CALENDAR = 'd0000000-0000-4000-8000-000000000001'

function note(id: string, userId: string, extra: Record<string, unknown> = {}) {
  return {
    id, user_id: userId, title: `Note ${id.slice(-1)}`, content_json: EMPTY_NOTE_DOCUMENT, content_markdown: null,
    plain_text: '', excerpt: '', schema_version: 1, version: 1, last_mutation_id: null, course_id: null,
    course_name: null, meeting_id: null, organization_id: null, linked_event_id: null, tags: [],
    source_provider: 'scholarcal', source_external_id: null, source_metadata: {}, occurred_at: null,
    sort_at: '2026-12-20T00:00:00Z', is_pinned: false, archived_at: null, deleted_at: null,
    created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z', ...extra,
  }
}

function seed() {
  return new NotesFakeDb({
    notes: [
      note(NOTE, ETHAN),
      note(PRIVATE, ETHAN),
      note(ORG_NOTE, ETHAN, { organization_id: ORG, sort_at: '2026-12-21T00:00:00Z' }),
    ],
    organizations: [{ id: ORG, name: 'Acme' }, { id: OTHER_ORG, name: 'Other' }],
    organization_members: [
      { organization_id: ORG, user_id: ETHAN, role: 'owner', accepted_at: '2026-12-01T00:00:00Z' },
      { organization_id: ORG, user_id: SAM, role: 'member', accepted_at: '2026-12-01T00:00:00Z' },
      { organization_id: ORG, user_id: PENDING, role: 'member', accepted_at: null },
      { organization_id: OTHER_ORG, user_id: FRAN, role: 'owner', accepted_at: '2026-12-01T00:00:00Z' },
    ],
    contacts: [
      { id: 'k1', user_id: ETHAN, name: 'Fran', email: 'fran@example.com' },
      { id: 'k2', user_id: ETHAN, name: 'Sam Lee', email: 'sam@example.com' },
      { id: 'k3', user_id: FRAN, name: 'Ghost', email: 'ghost@example.com' },
    ],
    shared_calendars: [{ id: CALENDAR, organization_id: ORG }],
  }, [
    { id: ETHAN, email: 'ethan@example.com', user_metadata: { full_name: 'Ethan' } },
    { id: FRAN, email: 'fran@example.com', user_metadata: { full_name: 'Fran' } },
    { id: SAM, email: 'sam@example.com' },
    { id: PENDING, email: 'pending@example.com' },
  ])
}

const recipients = (body: unknown) => shareNoteBodySchema.parse(body)

describe('ORG-007 shareNote', () => {
  it('shares with several people at once, reports each one, and notifies only new recipients (in_app + push)', async () => {
    const db = seed()
    const { results } = await shareNote(db, ETHAN, NOTE, recipients({
      recipients: [
        { contact_name: 'Fran', permission: 'edit' },
        { email: 'sam@example.com' },
        { email: 'nobody@example.com' },
        { recipient: 'Ghost' },
      ],
    }))
    expect(results.map((result) => [result.recipient, result.status])).toEqual([
      ['Fran', 'shared'],
      ['sam@example.com', 'shared'],
      ['nobody@example.com', 'not_found'],
      ['Ghost', 'not_found'], // Fran's contact, not Ethan's
    ])
    expect(results[0]).toMatchObject({ user_id: FRAN, permission: 'edit', name: 'Fran' })
    expect(db.rows('note_shares').map((row) => [row.shared_with_user_id, row.permission, row.shared_by])).toEqual([
      [FRAN, 'edit', ETHAN],
      [SAM, 'view', ETHAN],
    ])
    const queue = db.rows('notification_queue')
    expect(queue.map((row) => [row.user_id, row.channel, row.entity_type])).toEqual([
      [FRAN, 'in_app', 'note'], [FRAN, 'push', 'note'], [SAM, 'in_app', 'note'], [SAM, 'push', 'note'],
    ])
    expect(queue.every((row) => row.channel !== 'email' && row.channel !== 'sms')).toBe(true)
    expect(queue[0].title).toBe('Ethan shared a note with you')

    // Idempotent per (note, recipient): no new share, no second notice.
    const again = await shareNote(db, ETHAN, NOTE, recipients({ recipients: [{ recipient: 'fran@example.com', permission: 'edit' }, { user_id: SAM }] }))
    expect(again.results.map((result) => result.status)).toEqual(['already_shared', 'already_shared'])
    expect(db.rows('note_shares')).toHaveLength(2)
    expect(db.rows('notification_queue')).toHaveLength(4)

    // A new permission updates the share without notifying again.
    const updated = await shareNote(db, ETHAN, NOTE, recipients({ user_id: FRAN, permission: 'view' }))
    expect(updated.results[0].status).toBe('updated')
    expect(db.rows('note_shares').find((row) => row.shared_with_user_id === FRAN)?.permission).toBe('view')
    expect(db.rows('notification_queue')).toHaveLength(4)
  })

  it('dedupes a person named twice in one batch and refuses the author themself', async () => {
    const db = seed()
    const { results } = await shareNote(db, ETHAN, NOTE, recipients({
      recipients: [{ recipient: 'Fran' }, { email: 'fran@example.com' }, { user_id: ETHAN }],
    }))
    expect(results.map((result) => result.status)).toEqual(['shared', 'already_shared', 'self'])
    expect(db.rows('notification_queue')).toHaveLength(2)
  })

  it('reports an ambiguous contact name instead of guessing', async () => {
    const db = seed()
    db.rows('contacts').push({ id: 'k4', user_id: ETHAN, name: 'Sam Park', email: 'park@example.com' })
    const { results } = await shareNote(db, ETHAN, NOTE, recipients({ recipient: 'Sam' }))
    expect(results[0].status).toBe('ambiguous')
  })

  it('caps a batch at 50 recipients', () => {
    const many = Array.from({ length: 51 }, (_, index) => ({ email: `p${index}@example.com` }))
    expect(shareNoteBodySchema.safeParse({ recipients: many }).success).toBe(false)
    expect(shareNoteBodySchema.safeParse({ recipients: many.slice(0, 50) }).success).toBe(true)
  })

  it('lets only the author share, list and revoke', async () => {
    const db = seed()
    await shareNote(db, ETHAN, NOTE, recipients({ user_id: FRAN, permission: 'edit' }))
    // An edit-share holder can read but not share: 403.
    await expect(shareNote(db, FRAN, NOTE, recipients({ user_id: SAM }))).rejects.toMatchObject({ code: 'NOTE_FORBIDDEN', status: 403 })
    await expect(listNoteShares(db, FRAN, NOTE)).rejects.toMatchObject({ status: 403 })
    await expect(revokeNoteShare(db, FRAN, NOTE, FRAN)).rejects.toMatchObject({ status: 403 })
    // A stranger cannot even learn the note exists: 404.
    await expect(shareNote(db, SAM, PRIVATE, recipients({ user_id: FRAN }))).rejects.toMatchObject({ code: 'NOTE_NOT_FOUND', status: 404 })

    expect((await listNoteShares(db, ETHAN, NOTE)).map((share) => [share.shared_with_user_id, share.permission, share.name])).toEqual([[FRAN, 'edit', 'Fran']])
    expect(await revokeNoteShare(db, ETHAN, NOTE, FRAN)).toEqual({ revoked: true })
    await expect(getReadableNote(db, FRAN, NOTE)).rejects.toMatchObject({ status: 404 })
  })
})

describe('ORG-007 reading and editing', () => {
  it('shared users and accepted org members read; others, pending invitees and deleted notes do not', async () => {
    const db = seed()
    await shareNote(db, ETHAN, NOTE, recipients({ user_id: FRAN }))
    expect((await getReadableNote(db, FRAN, NOTE)).access).toMatchObject({ role: 'view', via: 'share', can_edit: false })
    expect((await getReadableNote(db, FRAN, NOTE)).author).toEqual({ id: ETHAN, name: 'Ethan' })
    expect((await getReadableNote(db, SAM, ORG_NOTE)).access).toMatchObject({ role: 'view', via: 'organization' })
    await expect(getReadableNote(db, SAM, PRIVATE)).rejects.toMatchObject({ status: 404 })
    await expect(getReadableNote(db, FRAN, ORG_NOTE)).rejects.toMatchObject({ status: 404 })
    await expect(getReadableNote(db, PENDING, ORG_NOTE)).rejects.toMatchObject({ status: 404 })
    db.rows('notes').find((row) => row.id === NOTE)!.deleted_at = '2026-12-22T00:00:00Z'
    await expect(getReadableNote(db, FRAN, NOTE)).rejects.toMatchObject({ status: 404 })
  })

  it('an edit share changes title and content with the version check; unchanged autosave fields pass', async () => {
    const db = seed()
    await shareNote(db, ETHAN, NOTE, recipients({ user_id: FRAN, permission: 'edit' }))
    const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fran review' }] }] }
    const result = await patchSharedNote(db, FRAN, NOTE, {
      expected_version: 1, title: 'Review', content_json: content as any, tags: [], is_pinned: false, course_name: null,
    } as any)
    expect(result.note).toMatchObject({ title: 'Review', version: 2, user_id: ETHAN })
    expect(db.rows('notes').find((row) => row.id === NOTE)?.plain_text).toContain('Fran review')
    // Stale version: conflict, nothing written.
    await expect(patchSharedNote(db, FRAN, NOTE, { expected_version: 1, title: 'Stale' } as any))
      .rejects.toBeInstanceOf(NotesServiceError)
    expect(db.rows('notes').find((row) => row.id === NOTE)?.title).toBe('Review')
  })

  it('an edit share cannot retag, pin, archive or relink; a view share and org members cannot edit at all', async () => {
    const db = seed()
    await shareNote(db, ETHAN, NOTE, recipients({ recipients: [{ user_id: FRAN, permission: 'edit' }, { user_id: SAM, permission: 'view' }] }))
    for (const change of [{ is_pinned: true }, { organization_id: OTHER_ORG }, { archived_at: '2026-12-22T00:00:00Z' }, { tags: ['x'] }, { linked_event_id: EVENT }]) {
      await expect(patchSharedNote(db, FRAN, NOTE, { expected_version: 1, ...change } as any)).rejects.toMatchObject({ status: 403 })
    }
    await expect(patchSharedNote(db, SAM, NOTE, { expected_version: 1, title: 'Nope' } as any)).rejects.toMatchObject({ status: 403 })
    await expect(patchSharedNote(db, SAM, ORG_NOTE, { expected_version: 1, title: 'Nope' } as any)).rejects.toMatchObject({ status: 403 })
    await expect(patchSharedNote(db, FRAN, PRIVATE, { expected_version: 1, title: 'Nope' } as any)).rejects.toMatchObject({ code: 'NOTE_NOT_FOUND' })
    expect(db.rows('notes').every((row) => row.version === 1)).toBe(true)
  })
})

describe('ORG-007 organization tags and lists', () => {
  it('the author tags with an accepted organization only; non-authors cannot retag', async () => {
    const db = seed()
    await expect(setNoteOrganization(db, ETHAN, NOTE, OTHER_ORG)).rejects.toMatchObject({ code: 'ORG_NOT_MEMBER', status: 403 })
    expect(await setNoteOrganization(db, ETHAN, NOTE, ORG)).toMatchObject({ organization_id: ORG, version: 1 })
    await expect(setNoteOrganization(db, SAM, NOTE, null)).rejects.toMatchObject({ status: 403 })
    expect(await setNoteOrganization(db, ETHAN, NOTE, null)).toMatchObject({ organization_id: null })
    // A pending invitee cannot tag with the organization either.
    db.rows('notes').push(note('b0000000-0000-4000-8000-000000000009', PENDING))
    await expect(setNoteOrganization(db, PENDING, 'b0000000-0000-4000-8000-000000000009', ORG)).rejects.toMatchObject({ code: 'ORG_NOT_MEMBER' })
  })

  it('"Shared with me" lists shared and org notes by others, with the author badge, and never the caller\'s own or unrelated notes', async () => {
    const db = seed()
    db.rows('notes').push(note('b0000000-0000-4000-8000-000000000004', SAM, { organization_id: ORG, title: 'Sam org note' }))
    await shareNote(db, ETHAN, NOTE, recipients({ user_id: SAM, permission: 'edit' }))
    const shared = await listSharedWithMe(db, SAM, { page: 1, limit: 50 })
    expect(shared.notes.map((row) => [row.id, row.access.role, row.author?.name])).toEqual([
      [ORG_NOTE, 'view', 'Ethan'],
      [NOTE, 'edit', 'Ethan'],
    ])
    expect(shared.count).toBe(2)
    expect((await listSharedWithMe(db, FRAN, { page: 1, limit: 50 })).notes).toEqual([])
    expect((await listSharedWithMe(db, PENDING, { page: 1, limit: 50 })).notes).toEqual([])
  })

  it('the organization filter lists every member\'s notes for members only', async () => {
    const db = seed()
    db.rows('notes').push(note('b0000000-0000-4000-8000-000000000004', SAM, { organization_id: ORG }))
    const listed = await listOrganizationNotes(db, ETHAN, ORG, { page: 1, limit: 50 })
    expect(listed.notes.map((row) => [row.id, row.access.role]).sort()).toEqual([
      ['b0000000-0000-4000-8000-000000000004', 'view'],
      [ORG_NOTE, 'author'],
    ].sort())
    await expect(listOrganizationNotes(db, FRAN, ORG, { page: 1, limit: 50 })).rejects.toMatchObject({ status: 403 })
    await expect(listOrganizationNotes(db, PENDING, ORG, { page: 1, limit: 50 })).rejects.toMatchObject({ status: 403 })
  })
})

describe('ORG-009 event writeups', () => {
  const eventAccess: EventAccessReader = async (_db, userId, eventId) => {
    if (eventId === EVENT && [ETHAN, SAM].includes(userId)) return { event: { id: EVENT, shared_calendar_id: CALENDAR }, canRead: true }
    return { event: null, canRead: false }
  }

  it('a writeup on an organization-calendar event defaults to that organization', async () => {
    const db = seed()
    expect(await prepareNoteLinks(db, SAM, { linked_event_id: EVENT }, { defaultOrganizationFromEvent: true, eventAccess }))
      .toEqual({ linked_event_id: EVENT, organization_id: ORG })
    // An explicit null keeps it untagged.
    expect(await prepareNoteLinks(db, SAM, { linked_event_id: EVENT, organization_id: null }, { defaultOrganizationFromEvent: true, eventAccess }))
      .toEqual({ linked_event_id: EVENT, organization_id: null })
  })

  it('refuses to link an event the caller cannot see, or tag an organization they are not in', async () => {
    const db = seed()
    await expect(prepareNoteLinks(db, FRAN, { linked_event_id: EVENT }, { eventAccess })).rejects.toMatchObject({ code: 'EVENT_NOT_ACCESSIBLE', status: 404 })
    await expect(prepareNoteLinks(db, ETHAN, { linked_event_id: HIDDEN_EVENT }, { eventAccess })).rejects.toMatchObject({ status: 404 })
    await expect(prepareNoteLinks(db, FRAN, { organization_id: ORG })).rejects.toMatchObject({ code: 'ORG_NOT_MEMBER' })
  })

  it('lists only the linked notes the viewer can read', async () => {
    const db = seed()
    db.rows('notes').push(
      note('b0000000-0000-4000-8000-000000000005', SAM, { linked_event_id: EVENT, organization_id: ORG, title: 'Sam writeup' }),
      note('b0000000-0000-4000-8000-000000000006', SAM, { linked_event_id: EVENT, title: 'Sam private draft' }),
      note('b0000000-0000-4000-8000-000000000007', ETHAN, { linked_event_id: EVENT, title: 'Ethan brief' }),
      note('b0000000-0000-4000-8000-000000000008', SAM, { linked_event_id: EVENT, title: 'deleted', organization_id: ORG, deleted_at: '2026-12-22T00:00:00Z' }),
    )
    const forEthan = await listEventLinkedNotes(db, ETHAN, EVENT, { eventAccess })
    expect(forEthan.map((row) => row.title)).toEqual(['Sam writeup', 'Ethan brief'])
    expect(forEthan[0].author).toEqual({ id: SAM, name: 'sam' })
    const forSam = await listEventLinkedNotes(db, SAM, EVENT, { eventAccess })
    expect(forSam.map((row) => row.title)).toEqual(['Sam writeup', 'Sam private draft'])
    await expect(listEventLinkedNotes(db, FRAN, EVENT, { eventAccess })).rejects.toMatchObject({ status: 404 })
  })
})

describe('share notices', () => {
  it('a failed notice never undoes the share', async () => {
    const db = seed()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { results } = await shareNote(db, ETHAN, NOTE, recipients({ user_id: FRAN }), { notify: async () => { throw new Error('queue down') } })
    expect(results[0].status).toBe('shared')
    expect(db.rows('note_shares')).toHaveLength(1)
    warn.mockRestore()
  })
})
