import { describe, expect, it } from 'vitest'
import { FakeDb } from '@/lib/knowledge/testFakeDb'
import { cardKey } from './flashcards'
import {
  StudyDeckError,
  getNudgePreferences,
  getStudyDeck,
  recordReview,
  runStudyNudgeSweep,
  saveNudgePreferences,
} from './studyDeck'

const OWNER = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'
const NOTE_A = '10000000-0000-4000-8000-00000000000a'
const NOTE_B = '10000000-0000-4000-8000-00000000000b'
const NOTE_X = '10000000-0000-4000-8000-00000000000c'
const NOW = new Date('2026-11-20T18:05:00Z') // 10:05 in Los Angeles

function noteRow(id: string, userId: string, markdown: string, extra: Record<string, unknown> = {}) {
  return { id, user_id: userId, title: `Note ${id.slice(-1)}`, course_name: null, content_markdown: markdown, plain_text: markdown, deleted_at: null, archived_at: null, sort_at: '2026-11-19T00:00:00Z', ...extra }
}

/** FakeDb plus the study_nudge_candidates RPC (mirrors the SQL: distinct owners, keyset by user id). */
function withCandidates(db: FakeDb, pageCap = 1000): FakeDb {
  const rpc = db.rpc.bind(db)
  db.rpc = async (fn: string, args: Record<string, any>) => {
    if (fn !== 'study_nudge_candidates') return rpc(fn, args)
    db.rpcCalls.push({ fn, args })
    const owners = [...new Set([
      ...db.rows('notes').filter((row) => !row.deleted_at && !row.archived_at).map((row) => row.user_id as string),
      ...db.rows('study_card_reviews').map((row) => row.user_id as string),
    ])].sort().filter((id) => !args.p_after || id > args.p_after)
    return { data: owners.slice(0, Math.min(args.p_limit ?? 1000, pageCap)).map((user_id) => ({ user_id })), error: null }
  }
  return db
}

function seed(candidatePageCap = 1000) {
  return withCandidates(new FakeDb({
    notes: [
      noteRow(NOTE_A, OWNER, 'Entropy :: measure of disorder\nEnthalpy :: total heat content', { sort_at: '2026-11-20T00:00:00Z' }),
      noteRow(NOTE_B, OWNER, 'Karnaugh map :: grid for boolean simplification'),
      noteRow(NOTE_X, OTHER, 'Secret term :: belongs to someone else'),
      noteRow('10000000-0000-4000-8000-00000000000d', OWNER, 'Deleted term :: should not appear', { deleted_at: '2026-11-01T00:00:00Z' }),
    ],
    study_card_reviews: [
      { user_id: OWNER, card_key: cardKey(NOTE_B, 'Karnaugh map'), note_id: NOTE_B, ease: '2.5', interval_days: 1, repetitions: 1, lapses: 0, due_at: '2026-11-19T00:00:00Z', last_reviewed_at: '2026-11-18T00:00:00Z' },
      { user_id: OWNER, card_key: cardKey(NOTE_A, 'Enthalpy'), note_id: NOTE_A, ease: '2.5', interval_days: 3, repetitions: 2, lapses: 0, due_at: '2026-11-25T00:00:00Z', last_reviewed_at: '2026-11-19T00:00:00Z' },
    ],
    user_settings: [{ user_id: OWNER, timezone: 'America/Los_Angeles' }, { user_id: OTHER, timezone: 'Asia/Tokyo' }],
  }), candidatePageCap)
}

describe('getStudyDeck (STD-002)', () => {
  it('TC-STD-002-05 returns due cards then new ones from the owner\'s live notes only', async () => {
    const deck = await getStudyDeck({ db: seed(), userId: OWNER, now: NOW })
    expect(deck.mode).toBe('due')
    expect(deck.cards.map((card) => [card.front, card.status])).toEqual([['Karnaugh map', 'due'], ['Entropy', 'new']])
    expect([deck.due_count, deck.new_count, deck.total_cards]).toEqual([1, 1, 3])
  })

  it('TC-STD-002-06 searches across all of the owner\'s cards, including scheduled ones', async () => {
    const deck = await getStudyDeck({ db: seed(), userId: OWNER, query: 'heat', now: NOW })
    expect(deck.mode).toBe('search')
    expect(deck.cards.map((card) => [card.front, card.status, card.interval_days])).toEqual([['Enthalpy', 'scheduled', 3]])
    expect((await getStudyDeck({ db: seed(), userId: OWNER, query: 'secret', now: NOW })).cards).toEqual([])
  })
})

describe('getStudyDeck under the PostgREST row cap (STD-002)', () => {
  it('TC-STD-002-07 reads every live note and every review row, so old notes and reviewed cards are never lost', async () => {
    const db = seed()
    db.maxRows = 3
    const older = '10000000-0000-4000-8000-0000000000ee'
    db.rows('notes').push(noteRow(older, OWNER, 'Oldest idea :: from long ago', { sort_at: '2020-01-01T00:00:00Z' }))
    for (let i = 0; i < 6; i += 1) {
      db.rows('notes').push(noteRow(`10000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, OWNER, `Filler ${i} :: filler card text`, { sort_at: '2026-11-18T00:00:00Z' }))
    }
    db.rows('study_card_reviews').push({ user_id: OWNER, card_key: cardKey(older, 'Oldest idea'), note_id: older, ease: '2.5', interval_days: 1, repetitions: 1, lapses: 0, due_at: '2026-11-01T00:00:00Z', last_reviewed_at: '2026-10-31T00:00:00Z' })
    for (let i = 0; i < 6; i += 1) {
      const noteId = `10000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`
      db.rows('study_card_reviews').push({ user_id: OWNER, card_key: cardKey(noteId, `Filler ${i}`), note_id: noteId, ease: '2.5', interval_days: 9, repetitions: 3, lapses: 0, due_at: '2026-12-30T00:00:00Z', last_reviewed_at: '2026-11-19T00:00:00Z' })
    }
    const deck = await getStudyDeck({ db, userId: OWNER, now: NOW })
    expect(deck.total_cards).toBe(10)
    expect(deck.cards[0]).toMatchObject({ front: 'Oldest idea', status: 'due' })
    // Six scheduled filler cards stay scheduled, not "new", though their rows span several capped pages.
    expect([deck.due_count, deck.new_count]).toEqual([2, 1])
    expect((await getStudyDeck({ db, userId: OWNER, query: 'oldest', now: NOW })).cards.map((card) => card.front)).toEqual(['Oldest idea'])
  })
})

describe('recordReview (STD-003)', () => {
  it('TC-STD-003-05 creates then advances the owner\'s review row', async () => {
    const db = seed()
    const key = cardKey(NOTE_A, 'Entropy')
    const first = await recordReview({ db, userId: OWNER, noteId: NOTE_A, cardKey: key, grade: 'good', now: NOW })
    expect(first).toMatchObject({ status: 'scheduled', interval_days: 1, repetitions: 1 })
    const second = await recordReview({ db, userId: OWNER, noteId: NOTE_A, cardKey: key, grade: 'good', now: NOW })
    expect(second).toMatchObject({ interval_days: 3, repetitions: 2 })
    expect(db.rows('study_card_reviews').filter((row) => row.card_key === key)).toEqual([
      expect.objectContaining({ user_id: OWNER, note_id: NOTE_A, last_grade: 'good', repetitions: 2 }),
    ])
  })

  it('TC-STD-003-06 refuses another user\'s note and keys from a different note', async () => {
    const db = seed()
    await expect(recordReview({ db, userId: OWNER, noteId: NOTE_X, cardKey: cardKey(NOTE_X, 'Secret term'), grade: 'easy', now: NOW }))
      .rejects.toMatchObject({ code: 'STUDY_NOTE_NOT_FOUND' })
    await expect(recordReview({ db, userId: OWNER, noteId: NOTE_A, cardKey: cardKey(NOTE_B, 'Karnaugh map'), grade: 'easy', now: NOW }))
      .rejects.toBeInstanceOf(StudyDeckError)
    expect(db.rows('study_card_reviews')).toHaveLength(2)
  })
})

describe('nudge preferences (STD-004)', () => {
  it('TC-STD-004-06 defaults to on at 10:00 and 19:00 and saves partial updates', async () => {
    const db = seed()
    expect(await getNudgePreferences(db, OWNER)).toEqual({ enabled: true, slots: ['10:00', '19:00'] })
    expect(await saveNudgePreferences(db, OWNER, { enabled: false }, NOW)).toEqual({ enabled: false, slots: ['10:00', '19:00'] })
    expect(await saveNudgePreferences(db, OWNER, { slots: ['21:00', '08:15'] }, NOW)).toEqual({ enabled: false, slots: ['08:15', '21:00'] })
  })
})

describe('runStudyNudgeSweep (STD-004)', () => {
  it('TC-STD-004-07 enqueues one in-app and one push nudge per user in a slot, idempotently', async () => {
    const db = seed()
    const summary = await runStudyNudgeSweep({ db, now: NOW })
    // OTHER is in Tokyo (03:05) and out of slot.
    expect(summary).toMatchObject({ candidates: 2, in_slot: 1, planned: 1, enqueued: 2, failed: 0 })
    const queued = db.rows('notification_queue')
    expect(queued.map((row) => [row.user_id, row.entity_type, row.channel, row.idempotency_key])).toEqual([
      [OWNER, 'study_card', 'in_app', 'study-nudge:' + OWNER + ':2026-11-20:10:00:in_app'],
      [OWNER, 'study_card', 'push', 'study-nudge:' + OWNER + ':2026-11-20:10:00:push'],
    ])
    expect(queued[1]).toMatchObject({ entity_id: NOTE_B, body: 'Define: Karnaugh map · from Note b', payload: expect.objectContaining({ url: '/notes?study=due' }) })
    expect(db.calls.find((call) => call.table === 'notification_queue')?.op).toBe('upsert')

    await runStudyNudgeSweep({ db, now: new Date(NOW.getTime() + 10 * 60_000) })
    expect(db.rows('notification_queue')).toHaveLength(2)
  })

  it('TC-STD-004-12 pages distinct owners, so owners with many notes never crowd out the rest', async () => {
    // Candidate pages of 2 owners: every page must be read, by owner id, not by note row.
    const db = seed(2)
    const busy = Array.from({ length: 5 }, (_, i) => `00000000-0000-4000-8000-00000000010${i}`)
    busy.forEach((userId, i) => {
      for (let n = 0; n < 4; n += 1) db.rows('notes').push(noteRow(`20000000-0000-4000-8000-0000000${i}${n}000`, userId, `Busy ${n} :: busy owner card`, { sort_at: '2026-11-20T01:00:00Z' }))
    })
    const late = 'ffffffff-0000-4000-8000-000000000001'
    db.rows('notes').push(noteRow('30000000-0000-4000-8000-000000000001', late, 'Alice idea :: one older note', { sort_at: '2020-01-01T00:00:00Z' }))
    db.rows('user_settings').push({ user_id: late, timezone: 'America/Los_Angeles' })
    const summary = await runStudyNudgeSweep({ db, now: NOW })
    expect(summary).toMatchObject({ candidates: 8, failed: 0 })
    expect(db.rows('notification_queue').filter((row) => row.user_id === late)).toHaveLength(2)
  })

  it('TC-STD-004-08 skips users who turned nudges off', async () => {
    const db = seed()
    db.rows('study_nudge_preferences').push({ user_id: OWNER, enabled: false, slots: ['10:00'] })
    const summary = await runStudyNudgeSweep({ db, now: NOW })
    expect(summary.in_slot).toBe(0)
    expect(db.rows('notification_queue')).toEqual([])
  })
})
