import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { FakeDb } from '@/lib/knowledge/testFakeDb'
import { callOpenAI } from '@/lib/meetings/openai'
import { MAX_MEETING_CARDS, MeetingStudyCardWriter, backfillMeetingStudyCards, parseMeetingStudyCards, readStoredMeetingCards, scheduleMeetingStudyCards, type MeetingCardModel } from './meetingCards'
import { getStudyDeck } from './studyDeck'
import { cardKey } from './flashcards'

vi.mock('@/lib/meetings/openai', () => ({ callOpenAI: vi.fn(async () => null) }))

const OWNER = '00000000-0000-4000-8000-000000000001'

function model(reply: string | null | Error): MeetingCardModel & { write: ReturnType<typeof vi.fn> } {
  return { name: 'test-model', write: vi.fn(async () => { if (reply instanceof Error) throw reply; return reply }) }
}

describe('AI meeting study cards (STD-009)', () => {
  it('TC-STD-009-01 keeps at most ten short cards: formulas whole, facts cut to three sentences, no duplicates', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ kind: 'fact', front: `Term ${i}`, back: `Meaning ${i}.` }))
    const reply = JSON.stringify({
      topic: '  Bayes’ theorem  ',
      cards: [
        { kind: 'formula', front: 'Bayes’ rule', back: 'P(A|B) = P(B|A) P(A) / P(B)' },
        { kind: 'fact', front: 'Prior', back: 'Belief before data. Set it first. Update it with evidence. Never peek.' },
        { kind: 'fact', front: 'prior', back: 'Duplicate.' },
        { kind: 'formula', front: 'Too long', back: `x = ${'y + '.repeat(100)}1` },
        { kind: 'fact', front: '', back: 'No front.' },
        'not a card',
        ...many,
      ],
    })
    const parsed = parseMeetingStudyCards(reply)!
    expect(parsed.topic).toBe('Bayes’ theorem')
    expect(parsed.cards).toHaveLength(MAX_MEETING_CARDS)
    expect(parsed.cards[0]).toEqual({ kind: 'formula', front: 'Bayes’ rule', back: 'P(A|B) = P(B|A) P(A) / P(B)' })
    expect(parsed.cards[1]).toEqual({ kind: 'fact', front: 'Prior', back: 'Belief before data. Set it first. Update it with evidence.' })
    expect(parsed.cards.map((card) => card.front)).not.toContain('Too long')
    expect(parseMeetingStudyCards('not json')).toBeNull()
    expect(parseMeetingStudyCards(JSON.stringify({ topic: 'x' }))).toBeNull()
    expect(parseMeetingStudyCards(JSON.stringify({ cards: [] }))).toEqual({ topic: null, cards: [] })
    expect(readStoredMeetingCards('garbage')).toEqual([])
  })

  it('TC-STD-009-02 saves one row per meeting and never throws when the model or the database fails', async () => {
    const db = new FakeDb({ meeting_study_cards: [] })
    const ok = model(JSON.stringify({ topic: 'Loans', cards: [{ kind: 'fact', front: 'Principal', back: 'The amount borrowed.' }] }))
    const writer = new MeetingStudyCardWriter(db, ok)
    await writer.write({ meetingId: 'm1', userId: OWNER, transcript: 'We covered loans.' })
    await writer.write({ meetingId: 'm1', userId: OWNER, transcript: 'We covered loans again.' })
    expect(db.rows('meeting_study_cards')).toHaveLength(1)
    expect(db.rows('meeting_study_cards')[0]).toMatchObject({ meeting_id: 'm1', user_id: OWNER, topic: 'Loans', model: 'test-model', cards: [{ kind: 'fact', front: 'Principal', back: 'The amount borrowed.' }] })

    const empty = model('{}')
    expect(await new MeetingStudyCardWriter(db, empty).write({ meetingId: 'm2', userId: OWNER, transcript: '  ' })).toBeNull()
    expect(empty.write).not.toHaveBeenCalled()
    await expect(new MeetingStudyCardWriter(db, model(new Error('boom'))).write({ meetingId: 'm3', userId: OWNER, transcript: 'x' })).resolves.toBeNull()
    const broken = { from: () => ({ upsert: async () => ({ error: { message: 'relation does not exist' } }) }) }
    await expect(new MeetingStudyCardWriter(broken, ok).write({ meetingId: 'm4', userId: OWNER, transcript: 'x' })).resolves.toBeNull()
  })

  it('TC-STD-009-03 meeting notes study the AI cards, labeled by the calendar event, else the AI topic', async () => {
    const note = (id: string, meetingId: string, day: number) => ({
      id, user_id: OWNER, title: `Meeting — 11/${day}/2026`, meeting_id: meetingId, occurred_at: `2026-11-0${day}T15:02:00Z`, course_name: null,
      content_markdown: '## Discussion\n- We talked about a lot of things for a long time', plain_text: '', deleted_at: null, archived_at: null, sort_at: `2026-11-0${day}T15:02:00Z`,
    })
    const db = new FakeDb({
      notes: [
        note('10000000-0000-4000-8000-0000000000b1', 'm1', 3),
        note('10000000-0000-4000-8000-0000000000b2', 'm2', 4),
        { ...note('10000000-0000-4000-8000-0000000000b3', 'm3', 5), content_markdown: 'Interest :: money paid for borrowing money' },
      ],
      meeting_sessions: [
        { id: 'm1', user_id: OWNER, started_at: '2026-11-03T15:02:00Z' },
        { id: 'm2', user_id: OWNER, started_at: '2026-11-04T15:02:00Z' },
        { id: 'm3', user_id: OWNER, started_at: '2026-11-05T15:02:00Z' },
      ],
      meeting_summaries: [{ meeting_id: 'm2', user_id: OWNER, headline: 'A long chat', updated_at: '2026-11-04T16:00:00Z' }],
      meeting_study_cards: [
        { meeting_id: 'm1', user_id: OWNER, topic: 'Loan basics', cards: [{ kind: 'formula', front: 'Simple interest', back: 'I = P r t' }] },
        { meeting_id: 'm2', user_id: OWNER, topic: 'Bayes’ theorem', cards: [{ kind: 'fact', front: 'What is a prior?', back: 'Belief before seeing data.' }] },
        { meeting_id: 'm3', user_id: '00000000-0000-4000-8000-000000000009', topic: 'Not yours', cards: [{ kind: 'fact', front: 'Leaked?', back: 'No.' }] },
      ],
      user_events: [{ id: 'e1', user_id: OWNER, title: 'FIN 300 Lecture', start_time: '2026-11-03T15:00:00Z', end_time: '2026-11-03T16:15:00Z', all_day: false }],
      external_events: [],
    })
    const deck = await getStudyDeck({ db, userId: OWNER, mode: 'all', now: new Date('2026-11-06T00:00:00Z') })
    expect(deck.cards.map((card) => [card.front, card.back, card.kind, card.noteTitle])).toEqual(expect.arrayContaining([
      ['Simple interest', 'I = P r t', 'formula', 'FIN 300 Lecture — 11/3/2026'],
      ['What is a prior?', 'Belief before seeing data.', 'qa', 'Bayes’ theorem — 11/4/2026'],
      ['Interest', 'money paid for borrowing money', 'definition', 'Meeting — 11/5/2026'],
    ]))
    expect(deck.cards).toHaveLength(3)
  })

  it('TC-STD-009-06 schedules the card call after the response, on the service-role client, never on the caller', async () => {
    const tasks: Array<() => Promise<void>> = []
    const admin = new FakeDb({ meeting_study_cards: [] })
    const createDb = vi.fn(() => admin)
    const ok = model(JSON.stringify({ topic: 'Loans', cards: [{ kind: 'fact', front: 'Principal', back: 'The amount borrowed.' }] }))
    scheduleMeetingStudyCards({ meetingId: 'm1', userId: OWNER, transcript: 'We covered loans.' }, { createDb, model: ok, schedule: (task) => tasks.push(task) })
    // Nothing runs until the response is sent.
    expect(tasks).toHaveLength(1)
    expect(createDb).not.toHaveBeenCalled()
    expect(ok.write).not.toHaveBeenCalled()
    await tasks[0]()
    expect(createDb).toHaveBeenCalledTimes(1)
    expect(admin.rows('meeting_study_cards')).toMatchObject([{ meeting_id: 'm1', user_id: OWNER, topic: 'Loans' }])

    scheduleMeetingStudyCards({ meetingId: 'm2', userId: OWNER, transcript: '  ' }, { createDb, model: ok, schedule: (task) => tasks.push(task) })
    expect(tasks).toHaveLength(1)
    const failing = vi.fn(() => { throw new Error('Supabase service role is not configured') })
    scheduleMeetingStudyCards({ meetingId: 'm3', userId: OWNER, transcript: 'x' }, { createDb: failing, model: ok, schedule: (task) => tasks.push(task) })
    await expect(tasks[1]()).resolves.toBeUndefined()
  })

  it('TC-STD-009-07 the OpenAI card model uses the shared transcript prefix and its own time budget', async () => {
    const { OpenAIMeetingCardModel, MEETING_CARDS_SYSTEM_PROMPT } = await import('./meetingCards')
    await new OpenAIMeetingCardModel(5_000).write('the transcript')
    const [prompt, transcript, options] = vi.mocked(callOpenAI).mock.calls.at(-1)!
    expect([prompt, transcript]).toEqual([MEETING_CARDS_SYSTEM_PROMPT, 'the transcript'])
    expect(options?.transcriptTask).toEqual({ sharedTranscriptPrefix: true })
    expect(options?.signal).toBeInstanceOf(AbortSignal)
  })

  it('TC-STD-009-08 a rule-based card graded before the AI cards landed stays in the deck with its schedule', async () => {
    const noteId = '10000000-0000-4000-8000-0000000000c1'
    const db = new FakeDb({
      notes: [{ id: noteId, user_id: OWNER, title: 'FIN 300', meeting_id: 'm1', occurred_at: '2026-11-03T15:02:00Z', course_name: null, content_markdown: 'Compound interest :: interest on interest\nPrincipal :: the amount borrowed', plain_text: '', deleted_at: null, archived_at: null, sort_at: '2026-11-03T15:02:00Z' }],
      meeting_sessions: [{ id: 'm1', user_id: OWNER, started_at: '2026-11-03T15:02:00Z' }],
      meeting_study_cards: [{ meeting_id: 'm1', user_id: OWNER, topic: 'Loans', cards: [{ kind: 'fact', front: 'How does compounding affect a loan?', back: 'Interest is charged on interest.' }] }],
      study_card_reviews: [{ user_id: OWNER, card_key: cardKey(noteId, 'Compound interest'), note_id: noteId, ease: '2.5', interval_days: 1, repetitions: 1, lapses: 0, due_at: '2026-11-04T00:00:00Z', last_reviewed_at: '2026-11-03T16:00:00Z' }],
    })
    const deck = await getStudyDeck({ db, userId: OWNER, mode: 'all', now: new Date('2026-11-05T00:00:00Z') })
    expect(deck.cards.map((card) => [card.front, card.status])).toEqual(expect.arrayContaining([
      ['How does compounding affect a loan?', 'new'],
      ['Compound interest', 'due'],
    ]))
    // The unreviewed rule card is replaced by the AI cards.
    expect(deck.cards.map((card) => card.front)).not.toContain('Principal')
  })

  it('TC-STD-009-09 older meetings get AI cards a few per deck load, after the response, from the owner\'s transcript only', async () => {
    const note = (id: string, meetingId: string) => ({ id, user_id: OWNER, title: 'Lecture', meeting_id: meetingId, occurred_at: null, course_name: null, content_markdown: 'Term :: meaning', plain_text: '', deleted_at: null, archived_at: null, sort_at: '2026-11-03T00:00:00Z' })
    const db = new FakeDb({
      notes: ['m1', 'm2', 'm3', 'm4', 'm5'].map((m, i) => note(`10000000-0000-4000-8000-0000000000d${i}`, m)),
      meeting_study_cards: [{ meeting_id: 'm5', user_id: OWNER, topic: null, cards: [] }],
      meeting_transcript_segments: [
        { meeting_id: 'm1', user_id: OWNER, segment_index: 0, text: 'Today: kinetic energy.' },
        { meeting_id: 'm2', user_id: '00000000-0000-4000-8000-000000000009', segment_index: 0, text: 'Someone else.' },
      ],
    })
    const missing: string[][] = []
    await getStudyDeck({ db, userId: OWNER, mode: 'all', onMissingMeetingCards: (ids) => missing.push(ids) })
    expect(missing).toEqual([['m1', 'm2', 'm3', 'm4']])

    const tasks: Array<() => Promise<void>> = []
    const ok = model(JSON.stringify({ topic: 'Energy', cards: [{ kind: 'formula', front: 'Kinetic energy', back: 'KE = 1/2 m v^2' }] }))
    backfillMeetingStudyCards({ userId: OWNER, meetingIds: missing[0] }, { createDb: () => db, model: ok, schedule: (task) => tasks.push(task) })
    expect(ok.write).not.toHaveBeenCalled()
    await tasks[0]()
    expect(ok.write).toHaveBeenCalledTimes(1)
    const rows = Object.fromEntries(db.rows('meeting_study_cards').map((row) => [row.meeting_id, row]))
    expect(rows.m1).toMatchObject({ topic: 'Energy', cards: [{ kind: 'formula', front: 'Kinetic energy', back: 'KE = 1/2 m v^2' }] })
    // No transcript of the owner's: marked so it is not tried again.
    expect(rows.m2).toMatchObject({ user_id: OWNER, cards: [] })
    expect(rows.m3).toMatchObject({ cards: [] })
    // Three per load.
    expect(rows.m4).toBeUndefined()

    // When the table cannot be read (before the migration), nothing is reported.
    const broken = new FakeDb({ notes: [note('10000000-0000-4000-8000-0000000000e1', 'm9')] })
    const original = broken.from.bind(broken)
    broken.from = ((table: string) => table === 'meeting_study_cards'
      ? { select: () => ({ eq: () => ({ in: async () => ({ data: null, error: { message: 'relation does not exist' } }) }) }) }
      : original(table)) as any
    const none: string[][] = []
    await getStudyDeck({ db: broken, userId: OWNER, mode: 'all', onMissingMeetingCards: (ids) => none.push(ids) })
    expect(none).toEqual([])
  })

  it('TC-STD-009-10 a meeting note never has more than 40 cards once AI cards join reviewed rule cards', async () => {
    const noteId = '10000000-0000-4000-8000-0000000000f1'
    const terms = Array.from({ length: 35 }, (_, i) => `Term ${i}`)
    const db = new FakeDb({
      notes: [{ id: noteId, user_id: OWNER, title: 'Lecture', meeting_id: 'm1', occurred_at: null, course_name: null, content_markdown: terms.map((t) => `${t} :: meaning of ${t}`).join('\n'), plain_text: '', deleted_at: null, archived_at: null, sort_at: '2026-11-03T00:00:00Z' }],
      meeting_study_cards: [{ meeting_id: 'm1', user_id: OWNER, topic: 'X', cards: Array.from({ length: 10 }, (_, i) => ({ kind: 'fact', front: `AI ${i}`, back: 'Fact.' })) }],
      study_card_reviews: terms.slice(0, 31).map((t) => ({ user_id: OWNER, card_key: cardKey(noteId, t), note_id: noteId, ease: '2.5', interval_days: 3, repetitions: 1, lapses: 0, due_at: '2026-12-01T00:00:00Z', last_reviewed_at: '2026-11-03T00:00:00Z' })),
    })
    const deck = await getStudyDeck({ db, userId: OWNER, mode: 'all', limit: 200, now: new Date('2026-11-05T00:00:00Z') })
    expect(deck.total_cards).toBe(40)
    expect(deck.cards.filter((card) => card.front.startsWith('Term'))).toHaveLength(31)
    expect(deck.cards.filter((card) => card.front.startsWith('AI'))).toHaveLength(9)
  })

  it('TC-STD-009-11 an AI card that shares a prompt with a reviewed rule card wins, keeping its schedule and its own answer', async () => {
    const noteId = '10000000-0000-4000-8000-0000000000a7'
    const db = new FakeDb({
      notes: [{ id: noteId, user_id: OWNER, title: 'Lecture', meeting_id: 'm1', occurred_at: null, course_name: null, content_markdown: 'Principal :: starting balance\nCompound interest :: interest on interest', plain_text: '', deleted_at: null, archived_at: null, sort_at: '2026-11-03T00:00:00Z' }],
      meeting_study_cards: [{ meeting_id: 'm1', user_id: OWNER, topic: 'Loans', cards: [{ kind: 'fact', front: 'Principal', back: 'The original amount borrowed, excluding interest.' }] }],
      study_card_reviews: ['Principal', 'Compound interest'].map((front) => ({ user_id: OWNER, card_key: cardKey(noteId, front), note_id: noteId, ease: '2.5', interval_days: 1, repetitions: 1, lapses: 0, due_at: '2026-11-04T00:00:00Z', last_reviewed_at: '2026-11-03T00:00:00Z' })),
    })
    const deck = await getStudyDeck({ db, userId: OWNER, mode: 'all', now: new Date('2026-11-05T00:00:00Z') })
    const principal = deck.cards.filter((card) => card.front === 'Principal')
    expect(principal).toHaveLength(1)
    expect(principal[0]).toMatchObject({ back: 'The original amount borrowed, excluding interest.', status: 'due' })
    expect(deck.cards.map((card) => card.front)).toContain('Compound interest')
  })

  it('TC-STD-009-13 an AI card that replaces a reviewed prompt keeps its slot even when it comes last', async () => {
    const noteId = '10000000-0000-4000-8000-0000000000a8'
    const terms = Array.from({ length: 32 }, (_, i) => `Term ${i}`)
    const ai = [...Array.from({ length: 9 }, (_, i) => ({ kind: 'fact', front: `AI ${i}`, back: 'Fact.' })), { kind: 'fact', front: 'Term 31', back: 'The AI answer.' }]
    const db = new FakeDb({
      notes: [{ id: noteId, user_id: OWNER, title: 'Lecture', meeting_id: 'm1', occurred_at: null, course_name: null, content_markdown: terms.map((t) => `${t} :: meaning of ${t}`).join('\n'), plain_text: '', deleted_at: null, archived_at: null, sort_at: '2026-11-03T00:00:00Z' }],
      meeting_study_cards: [{ meeting_id: 'm1', user_id: OWNER, topic: 'X', cards: ai }],
      study_card_reviews: terms.map((t) => ({ user_id: OWNER, card_key: cardKey(noteId, t), note_id: noteId, ease: '2.5', interval_days: 1, repetitions: 1, lapses: 0, due_at: '2026-11-04T00:00:00Z', last_reviewed_at: '2026-11-03T00:00:00Z' })),
    })
    const deck = await getStudyDeck({ db, userId: OWNER, mode: 'all', limit: 200, now: new Date('2026-11-05T00:00:00Z') })
    expect(deck.total_cards).toBe(40)
    expect(deck.cards.find((card) => card.front === 'Term 31')).toMatchObject({ back: 'The AI answer.', status: 'due' })
    expect(deck.cards.filter((card) => card.front.startsWith('Term'))).toHaveLength(32)
  })

  it('TC-STD-009-12 two deck loads close together backfill a meeting once and never replace cards already stored', async () => {
    const note = { id: '10000000-0000-4000-8000-0000000000b7', user_id: OWNER, title: 'Lecture', meeting_id: 'm1', occurred_at: null, course_name: null, content_markdown: 'x', plain_text: '', deleted_at: null, archived_at: null, sort_at: '2026-11-03T00:00:00Z' }
    const db = new FakeDb({ notes: [note], meeting_transcript_segments: [{ meeting_id: 'm1', user_id: OWNER, segment_index: 0, text: 'Simple interest.' }] })
    const tasks: Array<() => Promise<void>> = []
    const first = model(JSON.stringify({ topic: 'Loans', cards: [{ kind: 'fact', front: 'Simple interest', back: 'Interest on principal only.' }] }))
    const second = model(JSON.stringify({ topic: 'Loans', cards: [{ kind: 'fact', front: 'Interest charged on principal', back: 'Simple interest.' }] }))
    backfillMeetingStudyCards({ userId: OWNER, meetingIds: ['m1'] }, { createDb: () => db, model: first, schedule: (task) => tasks.push(task) })
    // The second load comes while the first is still pending: the meeting is already claimed.
    backfillMeetingStudyCards({ userId: OWNER, meetingIds: ['m1'] }, { createDb: () => db, model: second, schedule: (task) => tasks.push(task) })
    expect(tasks).toHaveLength(1)
    await tasks[0]()
    // A later load that read the deck before the write finished finds the row and skips the model.
    backfillMeetingStudyCards({ userId: OWNER, meetingIds: ['m1'] }, { createDb: () => db, model: second, schedule: (task) => tasks.push(task) })
    await tasks[1]()
    expect(second.write).not.toHaveBeenCalled()
    expect(db.rows('meeting_study_cards')).toMatchObject([{ meeting_id: 'm1', cards: [{ front: 'Simple interest' }] }])
    // And a backfill write never replaces a stored row.
    await new MeetingStudyCardWriter(db, second).write({ meetingId: 'm1', userId: OWNER, transcript: 'x', insertOnly: true })
    expect(db.rows('meeting_study_cards')).toMatchObject([{ cards: [{ front: 'Simple interest' }] }])
  })

  it('TC-STD-009-05 the migration adds an owner-readable, service-written table keyed by meeting', () => {
    const sql = readFileSync(join(process.cwd(), 'supabase/migrations/20261121100000_meeting_study_cards.sql'), 'utf8')
      .split(/\r?\n/).filter((line) => !line.trim().startsWith('--')).join('\n')
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.meeting_study_cards \(\s*meeting_id uuid PRIMARY KEY REFERENCES public\.meeting_sessions\(id\) ON DELETE CASCADE/)
    expect(sql).toContain('jsonb_array_length(cards) <= 10')
    expect(sql).toContain('ALTER TABLE public.meeting_study_cards ENABLE ROW LEVEL SECURITY')
    expect(sql).toMatch(/FOR SELECT TO authenticated USING \(user_id = auth\.uid\(\)\)/)
    expect(sql).not.toMatch(/FOR (INSERT|UPDATE|DELETE|ALL) TO authenticated/)
  })
})
