import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NotesFakeDb } from '@/lib/notes/testNotesDb'
import { EMPTY_NOTE_DOCUMENT } from '@/lib/notes/document'

/**
 * ORG-007/008/009 route wiring with an in-memory database that applies every
 * filter. Session routes get the caller from authenticateRequest; the
 * public routes from the API key. Both use the same fake service-role db, so
 * a route that forgets to filter by the caller leaks in these tests.
 */

const ETHAN = '11111111-1111-4111-8111-111111111111'
const FRAN = '22222222-2222-4222-8222-222222222222'
const SAM = '33333333-3333-4333-8333-333333333333'
const ORG = 'a0000000-0000-4000-8000-000000000001'
const NOTE = 'b0000000-0000-4000-8000-000000000001'
const MEETING = 'e0000000-0000-4000-8000-000000000001'
const EVENT = 'c0000000-0000-4000-8000-000000000001'
const CALENDAR = 'd0000000-0000-4000-8000-000000000001'

let db: NotesFakeDb
let caller = ETHAN

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => db }))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: async () => ({ user: { id: caller }, supabase: db, authMode: 'session' }),
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: async () => ({ userId: caller, keyId: 'key-1', scopes: ['agent:read', 'agent:write'] }),
  requireScope: (scopes: string[], scope: string) => scopes.includes(scope),
}))
vi.mock('@/lib/credits/agentWritePolicy', () => ({ requireUnmeteredAgentWrite: async () => undefined }))

import * as sessionShares from './[noteId]/shares/route'
import * as publicShares from '../public/v1/notes/[noteId]/shares/route'
import * as sessionNote from './[noteId]/route'
import * as sessionNotes from './route'
import * as publicNotes from '../public/v1/notes/route'
import * as publicNote from '../public/v1/notes/[noteId]/route'
import * as noteOrganization from './[noteId]/organization/route'
import * as eventNotes from '../events/[id]/notes/route'
import * as publicEventNotes from '../public/v1/events/[eventId]/notes/route'
import * as meeting from '../meetings/[meetingId]/route'
import * as meetings from '../meetings/route'

function note(id: string, userId: string, extra: Record<string, unknown> = {}) {
  return {
    id, user_id: userId, title: 'Plan', content_json: EMPTY_NOTE_DOCUMENT, content_markdown: null, plain_text: '',
    excerpt: '', schema_version: 1, version: 1, last_mutation_id: null, course_id: null, course_name: null,
    meeting_id: null, organization_id: null, linked_event_id: null, tags: [], source_provider: 'scholarcal',
    source_external_id: null, source_metadata: {}, occurred_at: null, sort_at: '2026-12-20T00:00:00Z', is_pinned: false,
    archived_at: null, deleted_at: null, created_at: '2026-12-20T00:00:00Z', updated_at: '2026-12-20T00:00:00Z', ...extra,
  }
}

const json = (method: string, body?: unknown, url = 'http://localhost/x') => new Request(url, {
  method,
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer key' },
  body: body === undefined ? undefined : JSON.stringify(body),
})
const noteParams = (noteId = NOTE) => ({ params: Promise.resolve({ noteId }) })

beforeEach(() => {
  caller = ETHAN
  db = new NotesFakeDb({
    notes: [note(NOTE, ETHAN)],
    organizations: [{ id: ORG, name: 'Acme' }],
    organization_members: [
      { organization_id: ORG, user_id: ETHAN, role: 'owner', accepted_at: '2026-12-01T00:00:00Z' },
      { organization_id: ORG, user_id: SAM, role: 'member', accepted_at: '2026-12-01T00:00:00Z' },
    ],
    contacts: [{ id: 'k1', user_id: ETHAN, name: 'Fran', email: 'fran@example.com' }],
    meeting_sessions: [
      { id: MEETING, user_id: ETHAN, title: 'Standup', status: 'completed', started_at: '2026-12-20T00:00:00Z', organization_id: null },
      { id: 'e0000000-0000-4000-8000-000000000002', user_id: ETHAN, title: 'Other', status: 'completed', started_at: '2026-12-19T00:00:00Z', organization_id: null },
      { id: 'e0000000-0000-4000-8000-000000000003', user_id: SAM, title: 'Sam meeting', status: 'completed', started_at: '2026-12-19T00:00:00Z', organization_id: ORG },
    ],
    user_events: [{ id: EVENT, user_id: ETHAN, shared_calendar_id: CALENDAR, title: 'Agent job' }],
    shared_calendars: [{ id: CALENDAR, owner_id: ETHAN, name: 'Acme work', color: null, description: null, organization_id: ORG }],
    shared_calendar_members: [],
  }, [
    { id: ETHAN, email: 'ethan@example.com', user_metadata: { full_name: 'Ethan' } },
    { id: FRAN, email: 'fran@example.com', user_metadata: { full_name: 'Fran' } },
    { id: SAM, email: 'sam@example.com' },
  ])
})

describe('ORG-007 share endpoints', () => {
  it('session POST shares with several recipients and reports an unknown one without failing the batch', async () => {
    const response = await sessionShares.POST(json('POST', {
      recipients: [{ contact_name: 'Fran', permission: 'edit' }, { email: 'sam@example.com' }, { email: 'stranger@example.com' }],
    }), noteParams())
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.results.map((result: { status: string }) => result.status)).toEqual(['shared', 'shared', 'not_found'])
    expect(body.shared).toBe(2)
    expect(db.rows('notification_queue').map((row) => row.channel)).toEqual(['in_app', 'push', 'in_app', 'push'])

    const listed = await (await sessionShares.GET(json('GET'), noteParams())).json()
    expect(listed.shares.map((share: { name: string }) => share.name)).toEqual(['Fran', 'sam'])

    const revoked = await sessionShares.DELETE(json('DELETE', undefined, `http://localhost/x?shared_with_user_id=${SAM}`), noteParams())
    expect(await revoked.json()).toEqual({ success: true, revoked: true })
  })

  it('public POST accepts a single recipient; a non-author key gets 403 and a bad body 400', async () => {
    const response = await publicShares.POST(json('POST', { recipient: 'fran@example.com' }), noteParams())
    expect((await response.json()).results[0]).toMatchObject({ status: 'shared', user_id: FRAN, permission: 'view' })
    caller = FRAN
    expect((await publicShares.POST(json('POST', { recipient: 'sam@example.com' }), noteParams())).status).toBe(403)
    expect((await publicShares.GET(json('GET'), noteParams())).status).toBe(403)
    caller = ETHAN
    expect((await publicShares.POST(json('POST', { recipients: [] }), noteParams())).status).toBe(400)
  })
})

describe('ORG-007 note routes for shared readers', () => {
  it('a view-share reader opens the note read-only, cannot edit or delete it', async () => {
    await sessionShares.POST(json('POST', { user_id: FRAN }), noteParams())
    caller = FRAN
    const opened = await (await sessionNote.GET(json('GET'), noteParams())).json()
    expect(opened.note.access).toMatchObject({ role: 'view', can_edit: false })
    expect(opened.note.author).toEqual({ id: ETHAN, name: 'Ethan' })
    expect((await sessionNote.PATCH(json('PATCH', { expected_version: 1, title: 'X' }), noteParams())).status).toBe(403)
    expect((await sessionNote.DELETE(json('DELETE'), noteParams())).status).toBe(403)
    expect(db.rows('notes')[0]).toMatchObject({ title: 'Plan', deleted_at: null })
  })

  it('an edit-share reader saves title/content through PATCH with the version check', async () => {
    await sessionShares.POST(json('POST', { user_id: FRAN, permission: 'edit' }), noteParams())
    caller = FRAN
    const saved = await sessionNote.PATCH(json('PATCH', { expected_version: 1, title: 'Fran edit', tags: [], is_pinned: false }), noteParams())
    expect(saved.status).toBe(200)
    expect((await saved.json()).note).toMatchObject({ title: 'Fran edit', version: 2 })
    expect((await sessionNote.PATCH(json('PATCH', { expected_version: 1, title: 'Stale' }), noteParams())).status).toBe(409)
    expect((await sessionNote.PATCH(json('PATCH', { expected_version: 2, is_pinned: true }), noteParams())).status).toBe(403)
  })

  it('an unrelated user gets 404 for read, edit and delete', async () => {
    caller = SAM
    expect((await sessionNote.GET(json('GET'), noteParams())).status).toBe(404)
    expect((await sessionNote.PATCH(json('PATCH', { expected_version: 1, title: 'X' }), noteParams())).status).toBe(404)
    expect((await publicNote.GET(json('GET'), noteParams())).status).toBe(404)
  })

  it('lists "Shared with me" and filters by organization; refuses an organization the caller is not in', async () => {
    db.rows('notes').push(note('b0000000-0000-4000-8000-000000000002', ETHAN, { organization_id: ORG, title: 'Org plan' }))
    caller = SAM
    const shared = await (await sessionNotes.GET(json('GET', undefined, 'http://localhost/api/notes?view=shared'))).json()
    expect(shared.notes.map((row: { title: string; author: { name: string } }) => [row.title, row.author.name])).toEqual([['Org plan', 'Ethan']])
    const byOrg = await (await publicNotes.GET(json('GET', undefined, `http://localhost/x?organization_id=${ORG}`))).json()
    expect(byOrg.notes.map((row: { title: string }) => row.title)).toEqual(['Org plan'])
    caller = FRAN
    expect((await sessionNotes.GET(json('GET', undefined, `http://localhost/x?organization_id=${ORG}`))).status).toBe(403)
  })

  it('the author retags through the organization route; another member cannot', async () => {
    const tagged = await noteOrganization.PUT(json('PUT', { organization_id: ORG }), noteParams())
    expect((await tagged.json()).note).toMatchObject({ organization_id: ORG, version: 1 })
    caller = SAM
    expect((await noteOrganization.PUT(json('PUT', { organization_id: null }), noteParams())).status).toBe(403)
    caller = FRAN
    expect((await noteOrganization.PUT(json('PUT', { organization_id: null }), noteParams())).status).toBe(404)
  })
})

describe('ORG-009 writeups through the routes', () => {
  it('creating a linked note defaults to the event\'s organization and lists it on the event for members', async () => {
    const created = await publicNotes.POST(json('POST', { title: 'Writeup', linked_event_id: EVENT }))
    expect(created.status).toBe(201)
    const body = await created.json()
    expect(body.note).toMatchObject({ linked_event_id: EVENT, organization_id: ORG })
    const listed = await (await eventNotes.GET(json('GET'), { params: Promise.resolve({ id: EVENT }) })).json()
    expect(listed.notes.map((row: { title: string }) => row.title)).toEqual(['Writeup'])
    const viaKey = await (await publicEventNotes.GET(json('GET'), { params: Promise.resolve({ eventId: EVENT }) })).json()
    expect(viaKey.notes).toHaveLength(1)
  })

  it('refuses to link an event the caller cannot see', async () => {
    caller = FRAN
    const created = await sessionNotes.POST(json('POST', { title: 'Sneaky', linked_event_id: EVENT }))
    expect(created.status).toBe(404)
    expect((await created.json()).code).toBe('EVENT_NOT_ACCESSIBLE')
    expect(db.rows('notes')).toHaveLength(1)
    expect((await eventNotes.GET(json('GET'), { params: Promise.resolve({ id: EVENT }) })).status).toBe(404)
  })
})

describe('ORG-008 meetings', () => {
  it('tags the owner\'s meeting with an organization they belong to and filters the list', async () => {
    const tagged = await meeting.PATCH(json('PATCH', { organization_id: ORG }), { params: Promise.resolve({ meetingId: MEETING }) })
    expect((await tagged.json()).data).toMatchObject({ id: MEETING, organization_id: ORG })
    const listed = await (await meetings.GET(json('GET', undefined, `http://localhost/api/meetings?organization_id=${ORG}`))).json()
    // Only the caller's own meetings: Sam's org-tagged meeting stays private to Sam.
    expect(listed.data.map((row: { id: string }) => row.id)).toEqual([MEETING])
    expect((await meetings.GET(json('GET', undefined, 'http://localhost/api/meetings?organization_id=nope'))).status).toBe(400)
  })

  it('refuses a foreign organization or someone else\'s meeting', async () => {
    caller = FRAN
    expect((await meeting.PATCH(json('PATCH', { organization_id: ORG }), { params: Promise.resolve({ meetingId: MEETING }) })).status).toBe(403)
    caller = SAM
    expect((await meeting.PATCH(json('PATCH', { organization_id: ORG }), { params: Promise.resolve({ meetingId: MEETING }) })).status).toBe(404)
    expect(db.rows('meeting_sessions')[0].organization_id).toBeNull()
  })
})
