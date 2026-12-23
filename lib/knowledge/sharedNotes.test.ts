import { describe, expect, it } from 'vitest'
import { KnowledgeAsker } from './answer'
import { findRelated, searchKnowledge } from './search'
import { NoteSource } from './sources'
import { FakeDb } from './testFakeDb'

/**
 * ORG-007 (D10 as changed by Ethan, Dec 22): notes shared with the caller, or
 * tagged with an organization they are an accepted member of, appear in the
 * caller's knowledge search, /ask and related, labelled with their author.
 * The fake RPC below mirrors the SQL in 20261223130000_note_sharing.sql
 * (checked for real in supabase/tests/note_sharing.sql): the caller's own
 * chunks, plus NOTE chunks readable through note_shares or an accepted
 * membership, evaluated at query time.
 */

const AUTHOR = '11111111-1111-4111-8111-111111111111'
const READER = '22222222-2222-4222-8222-222222222222'
const STRANGER = '33333333-3333-4333-8333-333333333333'
const SHARED_NOTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PRIVATE_NOTE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const ORG_NOTE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const AUTHOR_MEETING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const READER_NOTE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const ORG = 'f0000000-0000-4000-8000-000000000001'

function chunk(userId: string, sourceType: string, sourceId: string, text: string, extra: Record<string, unknown> = {}) {
  return {
    id: `${userId}-${sourceType}-${sourceId}`, user_id: userId, source_type: sourceType, source_id: sourceId, chunk_index: 0,
    content: `Header\n\n${text}`, metadata: { title: `${sourceType} ${sourceId.slice(0, 4)}` }, occurred_at: '2026-12-20T15:00:00Z',
    embedding: '[1,1,0]', ...extra,
  }
}

function readableShared(db: FakeDb, userId: string): Set<string> {
  const orgs = new Set(db.rows('organization_members').filter((m) => m.user_id === userId && m.accepted_at).map((m) => m.organization_id))
  const shares = new Set(db.rows('note_shares').filter((s) => s.shared_with_user_id === userId).map((s) => s.note_id))
  return new Set(db.rows('notes')
    .filter((n) => n.user_id !== userId && !n.deleted_at && (shares.has(n.id) || (n.organization_id && orgs.has(n.organization_id))))
    .map((n) => `${n.user_id}:${n.id}`))
}

function setup() {
  const db = new FakeDb({
    notes: [
      { id: SHARED_NOTE, user_id: AUTHOR, deleted_at: null, organization_id: null, title: 'Release plan' },
      { id: PRIVATE_NOTE, user_id: AUTHOR, deleted_at: null, organization_id: null, title: 'Diary' },
      { id: ORG_NOTE, user_id: AUTHOR, deleted_at: null, organization_id: ORG, title: 'Org plan' },
      { id: READER_NOTE, user_id: READER, deleted_at: null, organization_id: null, title: 'Mine' },
    ],
    note_shares: [{ note_id: SHARED_NOTE, shared_with_user_id: READER, permission: 'view' }],
    organization_members: [
      { organization_id: ORG, user_id: AUTHOR, accepted_at: '2026-12-01T00:00:00Z' },
      { organization_id: ORG, user_id: STRANGER, accepted_at: null },
    ],
    knowledge_chunks: [
      chunk(AUTHOR, 'note', SHARED_NOTE, 'release checklist for the launch', { metadata: { title: 'Release plan', meeting_id: AUTHOR_MEETING } }),
      chunk(AUTHOR, 'note', PRIVATE_NOTE, 'release worries, private'),
      chunk(AUTHOR, 'note', ORG_NOTE, 'release org timeline'),
      chunk(AUTHOR, 'meeting_summary', AUTHOR_MEETING, 'release meeting summary'),
      chunk(AUTHOR, 'meeting_transcript', AUTHOR_MEETING, 'release transcript'),
      chunk(READER, 'note', READER_NOTE, 'my own release notes'),
    ],
  })
  ;(db as any).auth = {
    admin: {
      getUserById: async (id: string) => ({ data: { user: id === AUTHOR ? { id, email: 'ethan@example.com', user_metadata: { full_name: 'Ethan' } } : null } }),
    },
  }
  const rpc = db.rpc.bind(db)
  db.rpc = async (fn: string, args: Record<string, any>) => {
    if (fn !== 'search_knowledge_chunks' && fn !== 'match_related_knowledge') return rpc(fn, args)
    db.rpcCalls.push({ fn, args })
    const shared = readableShared(db, args.match_user_id)
    const rows = db.rows('knowledge_chunks')
      .filter((row) => row.user_id === args.match_user_id || (row.source_type === 'note' && shared.has(`${row.user_id}:${row.source_id}`)))
      .filter((row) => !args.filter_source_types || args.filter_source_types.includes(row.source_type))
      .filter((row) => fn === 'search_knowledge_chunks' || !(row.source_type === args.anchor_source_type && row.source_id === args.anchor_source_id))
      .map((row) => ({ ...row, similarity: 0.8, keyword_rank: 0.5, score: 0.8, owner_user_id: row.user_id }))
    return { data: rows, error: null }
  }
  return db
}

describe('ORG-007 shared notes in knowledge search', () => {
  it('returns shared and own notes, labels the author, and never the author\'s private notes or meetings', async () => {
    const db = setup()
    const result = await searchKnowledge({ db, userId: READER, embedder: null, params: { query: 'release', limit: 20 } })
    const hits = result.results.map((hit) => [hit.source_id, hit.author?.name ?? null, Boolean(hit.shared)])
    expect(hits).toEqual(expect.arrayContaining([[SHARED_NOTE, 'Ethan', true], [READER_NOTE, null, false]]))
    expect(hits).toHaveLength(2)
    const shared = result.results.find((hit) => hit.source_id === SHARED_NOTE)!
    expect(shared.metadata).toMatchObject({ shared: true, author_name: 'Ethan' })
    expect(shared.links.app).toBe(`/notes/${SHARED_NOTE}`)
  })

  it('stops showing a note as soon as the share is revoked', async () => {
    const db = setup()
    db.tables.note_shares = []
    const result = await searchKnowledge({ db, userId: READER, embedder: null, params: { query: 'release', limit: 20 } })
    expect(result.results.map((hit) => hit.source_id)).toEqual([READER_NOTE])
  })

  it('a pending invitee does not see organization notes', async () => {
    const db = setup()
    const result = await searchKnowledge({ db, userId: STRANGER, embedder: null, params: { query: 'release', limit: 20 } })
    expect(result.results).toEqual([])
  })

  it('/ask answers from a shared note as its own cited source, without reaching the author\'s meeting', async () => {
    const db = setup()
    const asker = new KnowledgeAsker({ db, embedder: null, complete: null, now: () => new Date('2026-12-22T12:00:00Z') })
    const outcome = await asker.ask(READER, { question: 'what is the release checklist?' })
    expect(outcome.status).toBe('fallback')
    expect(outcome.response.meetings).toEqual([
      expect.objectContaining({ meeting_id: null, note_id: SHARED_NOTE, author: 'Ethan', app_link: `/notes/${SHARED_NOTE}` }),
    ])
    expect(JSON.stringify(outcome.response)).not.toContain(AUTHOR_MEETING)
  })

  it('related can anchor on a shared note and returns only what the reader can read', async () => {
    const db = setup()
    const related = await findRelated({ db, userId: READER, embedder: null, sourceType: 'note', sourceId: SHARED_NOTE })
    expect(related?.anchor.title).toBe('Release plan')
    expect(related?.related.map((hit) => hit.source_id)).toEqual([READER_NOTE])
    expect(await findRelated({ db, userId: STRANGER, embedder: null, sourceType: 'note', sourceId: SHARED_NOTE })).toBeNull()
  })

  it('indexing stays per author: the reader\'s note source never loads someone else\'s note', async () => {
    const db = setup()
    db.rows('notes').forEach((row) => Object.assign(row, { plain_text: 'release checklist text long enough', occurred_at: null, updated_at: '2026-12-20T00:00:00Z', tags: [] }))
    const loaded = await new NoteSource().loadMany(db, READER, [SHARED_NOTE, READER_NOTE])
    expect(loaded.get(SHARED_NOTE)).toBeNull()
    expect(loaded.get(READER_NOTE)).not.toBeNull()
  })
})
