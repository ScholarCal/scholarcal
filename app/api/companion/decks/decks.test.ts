import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET as poll } from '../route'
import { GET as list } from './route'
import { GET as read } from './[deckId]/route'
import { POST as send } from '../../public/v1/companion/flashcard-decks/route'
import { cardsFromDeckNote, deckNoteDocument } from '@/lib/companion/flashcardDecks'
import { noteDocumentToPlainText } from '@/lib/notes/document'

const mocks = vi.hoisted(() => ({ agent: vi.fn(), auth: vi.fn(), tier: vi.fn() }))
vi.mock('@/lib/publicApi/agentAuth', () => ({ authenticateAgentKey: mocks.agent }))
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: mocks.auth }))
vi.mock('@/lib/billing/serverEntitlements', () => ({ resolveFreshBillingTier: mocks.tier }))

type Row = Record<string, any>
// Only the filters and canonical write behavior used by these routes.
function database() {
  const notes: Row[] = []
  const from = (table: string) => {
    const rows = table === 'notes' ? notes : []
    const conditions: Array<(row: Row) => boolean> = []
    let update: Row | undefined
    let insertion: Row | undefined
    let take = Infinity
    let sort: { field: string; direction: number } | undefined
    function result() {
      if (insertion) {
        const candidate = insertion
        if (notes.some((row) => row.user_id === candidate.user_id && row.source_external_id === candidate.source_external_id)) {
          return { data: null, error: { code: '23505' } }
        }
        const row = { id: randomUUID(), created_at: new Date().toISOString(), ...insertion }
        rows.push(row)
        return { data: [row], error: null }
      }
      const selected = rows.filter((row) => conditions.every((condition) => condition(row)))
      if (sort) {
        const { field, direction } = sort
        selected.sort((a, b) => direction * String(a[field]).localeCompare(String(b[field])))
      }
      if (update) for (const row of selected) Object.assign(row, update)
      return { data: selected.slice(0, take), error: null }
    }
    const query = {
      select: () => query,
      eq(field: string, value: unknown) { conditions.push((row) => row[field] === value); return query },
      is(field: string) { conditions.push((row) => row[field] == null); return query },
      contains(field: string, values: string[]) { conditions.push((row) => values.every((value) => row[field]?.includes(value))); return query },
      like(field: string, value: string) { conditions.push((row) => row[field]?.startsWith(value.slice(0, -1))); return query },
      gt(field: string, value: string) { conditions.push((row) => row[field] > value); return query },
      gte(field: string, value: string) {
        const [column, key] = field.split('->>')
        conditions.push((row) => (key ? row[column]?.[key] : row[column]) >= value)
        return query
      },
      lte: () => query,
      in: () => query,
      order(field: string, options?: { ascending: boolean }) { sort = { field, direction: options?.ascending === false ? -1 : 1 }; return query },
      limit(count: number) { take = count; return query },
      insert(row: Row) { insertion = row; return query },
      update(row: Row) { update = row; return query },
      async maybeSingle() { const r = result(); return { data: r.data?.[0] ?? null, error: r.error } },
      async single() { return query.maybeSingle() },
      then<T>(resolve: (value: ReturnType<typeof result>) => T) { return Promise.resolve(result()).then(resolve) },
    }
    return query
  }
  return { notes, from }
}

const owner = 'student'
const session = new Request('http://localhost/api/companion/decks')
const sample = { title: 'Algorithms', course: 'CS', cards: [{ q: 'Runtime?', a: 'O(n log n)', topic: 'Sorting', source: 'Lecture 2' }] }
const submit = (body: unknown) => send(new Request('http://localhost/api/public/v1/companion/flashcard-decks', {
  method: 'POST', body: JSON.stringify(body),
}))
const params = (deckId: string) => ({ params: Promise.resolve({ deckId }) })

let db: ReturnType<typeof database>
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('CREDITS_LIVE', 'false')
  db = database()
  mocks.agent.mockResolvedValue({ ok: true, principal: { db, userId: owner, keyId: 'key' } })
  mocks.auth.mockResolvedValue({ supabase: db, user: { id: owner } })
  mocks.tier.mockResolvedValue('pro')
})
afterEach(() => vi.unstubAllEnvs())

describe('STD-010 companion decks', () => {
  it('stores a searchable note, round-trips cards and updates the same owned deck', async () => {
    const response = await submit(sample)
    expect(response.status).toBe(201)
    const { deck } = await response.json()
    expect(db.notes[0]).toMatchObject({ user_id: owner, tags: ['flashcards'], course_name: 'CS' })
    expect(db.notes[0].content_markdown).toContain('Q: Runtime?')

    const update = await submit({ ...sample, title: 'ALGORITHMS', cards: [{ q: 'Space?', a: 'O(n)' }] })
    expect(update.status).toBe(200)
    expect((await update.json()).deck.id).toBe(deck.id)
    expect(db.notes).toHaveLength(1)
    const detail = await (await read(session, params(deck.id))).json()
    expect(detail.deck.cards).toEqual([{ id: expect.any(String), q: 'Space?', a: 'O(n)' }])
    expect((await (await list(session)).json()).decks).toEqual([{ id: deck.id, title: 'ALGORITHMS', course: 'CS' }])
  })

  it('keeps concurrent sends to the same title and course in one note', async () => {
    const responses = await Promise.all([submit(sample), submit(sample)])
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 201])
    expect(db.notes).toHaveLength(1)
  })

  it('rejects unauthorized callers and keeps archived and foreign notes out of the companion', async () => {
    const auth = { ok: false, response: new Response(null, { status: 403 }) }
    mocks.agent.mockResolvedValueOnce(auth)
    expect((await submit(sample)).status).toBe(403)
    expect(db.notes).toHaveLength(0)
    expect((await submit({ ...sample, cards: [] })).status).toBe(400)
    await submit(sample)
    const id = db.notes[0].id
    mocks.auth.mockResolvedValueOnce(null)
    expect((await list(session)).status).toBe(401)
    mocks.tier.mockResolvedValueOnce('free')
    expect((await list(session)).status).toBe(403)
    db.notes[0].user_id = 'another-owner'
    expect((await read(session, params(id))).status).toBe(404)
    expect((await (await list(session)).json()).decks).toEqual([])
    db.notes[0].user_id = owner
    db.notes[0].archived_at = new Date().toISOString()
    expect((await read(session, params(id))).status).toBe(404)
  })

  it('includes a requested deck in the existing reminder poll for its owner only', async () => {
    await submit(sample)
    expect((await (await poll(session)).json()).reminders).toEqual([])
    const response = await submit({ ...sample, open_on_companion: true })
    expect((await response.json()).open_requested).toBe(true)
    const reminders = (await (await poll(session)).json()).reminders
    expect(reminders).toEqual([{
      id: expect.stringMatching(/^deck:/), text: 'New deck: Algorithms',
      card: { kind: 'deck', id: db.notes[0].id, title: 'Algorithms', starts: expect.any(Number) },
    }])
    mocks.auth.mockResolvedValueOnce({ supabase: db, user: { id: 'another-owner' } })
    expect((await (await poll(session)).json()).reminders).toEqual([])
    db.notes[0].source_metadata.companion_open_at = new Date(Date.now() - 6 * 60_000).toISOString()
    expect((await (await poll(session)).json()).reminders).toEqual([])
  })

  it('preserves literal text and topics with distinct stable ids for duplicate cards', () => {
    const repeated = { q: '**What?**', a: 'a < b', source: 'Lecture #2', topic: 'Comparisons' }
    const doc = deckNoteDocument([repeated, repeated])
    const cards = cardsFromDeckNote(noteDocumentToPlainText(doc))
    expect(cards).toEqual([expect.objectContaining(repeated), expect.objectContaining(repeated)])
    expect(cards[0].id).not.toBe(cards[1].id)
    expect(cardsFromDeckNote(noteDocumentToPlainText(doc))).toEqual(cards)
    expect(cardsFromDeckNote('Q: Who?\nA: The owner.')).toEqual([
      { id: expect.any(String), q: 'Who?', a: 'The owner.' },
    ])
  })
})
