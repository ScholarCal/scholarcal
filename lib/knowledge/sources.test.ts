import { describe, expect, it } from 'vitest'
import {
  CalendarEventSource,
  EmailSource,
  MeetingSummarySource,
  MeetingTranscriptSource,
  NoteSource,
  renderMeetingSummary,
  selectAll,
  stripMeetingSummaryFromNote,
} from './sources'
import { FakeDb } from './testFakeDb'

const OWNER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const MEETING = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const DELETED_MEETING = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const NOTE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const MAIL = 'ffffffff-ffff-4fff-8fff-ffffffffffff'

const summaryMarkdown = '## Key points\n\n- Golden approved the budget\n- Launch moves to March'

function seed() {
  return new FakeDb({
    meeting_sessions: [
      { id: MEETING, user_id: OWNER, title: 'Meeting 11/3/2026', started_at: '2026-11-03T15:00:00Z', deleted_at: null },
      { id: DELETED_MEETING, user_id: OWNER, title: 'Gone', started_at: '2026-11-01T15:00:00Z', deleted_at: '2026-11-02T00:00:00Z' },
    ],
    meeting_summaries: [
      { meeting_id: MEETING, user_id: OWNER, headline: 'Budget approved for launch', summary_markdown: summaryMarkdown, decisions: ['Ship in March'], risks: ['Hiring delay'] },
      { meeting_id: DELETED_MEETING, user_id: OWNER, headline: 'x', summary_markdown: 'y', decisions: [], risks: [] },
    ],
    meeting_transcript_segments: [
      { meeting_id: MEETING, user_id: OWNER, segment_index: 1, started_at_ms: 5_000, ended_at_ms: 9_000, speaker_label: 'Golden', text: 'The budget is approved.' },
      { meeting_id: MEETING, user_id: OWNER, segment_index: 0, started_at_ms: 0, ended_at_ms: 4_000, speaker_label: 'Ethan', text: 'Where are we on budget?' },
      { meeting_id: MEETING, user_id: OTHER, segment_index: 2, started_at_ms: 0, ended_at_ms: 1, speaker_label: null, text: 'not mine' },
    ],
    notes: [{
      id: NOTE, user_id: OWNER, title: 'Budget approved for launch', meeting_id: MEETING, occurred_at: '2026-11-03T15:00:00Z',
      updated_at: '2026-11-03T16:00:00Z', deleted_at: null, tags: ['grant'], course_name: null, archived_at: null,
      plain_text: 'My own prep: ask Golden about travel money and the conference.\n\nKey points\nGolden approved the budget\nLaunch moves to March\nDecisions\nShip in March\nRisks\nHiring delay\nAction items\nEmail the board',
    }],
    sent_emails: [{ id: MAIL, user_id: OWNER, provider: 'google', recipient_to: ['golden@example.com'], recipient_cc: null, subject: 'Budget follow-up', body_preview: 'Thanks for approving.', sent_at: '2026-11-04T10:00:00Z' }],
    inbox_messages: [{ id: MAIL, user_id: OWNER, provider: 'google', thread_id: 't1', from_email: 'golden@example.com', from_name: 'Golden', to_emails: ['me@example.com'], subject: 'Re: budget', snippet: 's', body_preview: 'Sounds good', ai_summary: null, received_at: '2026-11-05T10:00:00Z', is_stale: false }],
  })
}

describe('knowledge source adapters (KNW-001)', () => {
  it('TC-KNW-SRC-01: a meeting summary renders headline, summary, decisions and risks; deleted meetings are gone', async () => {
    const docs = await new MeetingSummarySource().loadMany(seed(), OWNER, [MEETING, DELETED_MEETING])
    const doc = docs.get(MEETING)!
    expect(doc.title).toBe('Budget approved for launch')
    expect(doc.metadata).toMatchObject({ meeting_id: MEETING, started_at: '2026-11-03T15:00:00Z' })
    expect(doc.chunks[0].content).toContain('Meeting summary: Budget approved for launch (2026-11-03)')
    expect(doc.chunks[0].content).toContain('Decisions:\n- Ship in March')
    expect(doc.chunks[0].content).toContain('Risks:\n- Hiring delay')
    expect(docs.get(DELETED_MEETING)).toBeNull()
    expect(renderMeetingSummary({ meeting_id: 'm', headline: null, summary_markdown: null, decisions: null, risks: [{ text: 'obj' }] })).toBe('Risks:\n- obj')
  })

  it('TC-KNW-SRC-02: transcript chunks are owner-only, ordered and carry timestamps', async () => {
    const db = seed()
    const docs = await new MeetingTranscriptSource().loadMany(db, OWNER, [MEETING])
    const doc = docs.get(MEETING)!
    expect(doc.chunks).toHaveLength(1)
    expect(doc.chunks[0].content).toMatch(/\[00:00\] Ethan: Where are we on budget\?\n\[00:05\] Golden: The budget is approved\./)
    expect(doc.chunks[0].content).not.toContain('not mine')
    expect(doc.chunks[0].metadata).toMatchObject({ start_ms: 0, end_ms: 9_000, segment_from: 0, segment_to: 1 })
    expect(await new MeetingTranscriptSource().listSourceIds(db, OWNER)).toEqual([MEETING])
  })

  it('TC-KNW-SRC-03: a meeting note indexes only what it adds beyond the meeting summary', async () => {
    const docs = await new NoteSource().loadMany(seed(), OWNER, [NOTE])
    const content = docs.get(NOTE)!.chunks.map((chunk) => chunk.content).join('\n')
    expect(content).toContain('My own prep: ask Golden about travel money')
    expect(content).toContain('Email the board')
    expect(content).not.toContain('Golden approved the budget')
    expect(content).not.toContain('Ship in March')
    expect(docs.get(NOTE)!.metadata).toMatchObject({ note_id: NOTE, meeting_id: MEETING, tags: ['grant'] })
  })

  it('TC-KNW-SRC-04: a meeting note holding only the summary produces no chunks', () => {
    expect(stripMeetingSummaryFromNote('Key points\nGolden approved the budget\nLaunch moves to March', {
      summary_markdown: summaryMarkdown, decisions: [], risks: [],
    })).toBe('')
    expect(stripMeetingSummaryFromNote('unrelated', null)).toBe('unrelated')
  })

  it('TC-KNW-SRC-05: soft-deleted notes and canceled events load as gone', async () => {
    const db = seed()
    db.rows('notes')[0].deleted_at = '2026-11-06T00:00:00Z'
    expect((await new NoteSource().loadMany(db, OWNER, [NOTE])).get(NOTE)).toBeNull()

    const events = new FakeDb({ user_events: [
      { id: MEETING, user_id: OWNER, title: 'Sync', description: null, location: null, start_time: '2026-11-03T15:00:00Z', end_time: '2026-11-03T16:00:00Z', status: 'canceled', all_day: false, kind: 'event', shared_calendar_id: null },
    ] })
    expect((await new CalendarEventSource().loadMany(events, OWNER, [MEETING])).get(MEETING)).toBeNull()
    expect(await new CalendarEventSource().listSourceIds(events, OWNER)).toEqual([])
  })

  it('TC-KNW-SRC-06: email covers sent mail and the synced inbox, skipping stale inbox rows', async () => {
    const db = seed()
    const source = new EmailSource()
    const ids = await source.listSourceIds(db, OWNER)
    expect(ids).toEqual([`sent:${MAIL}`, `inbox:${MAIL}`])
    const docs = await source.loadMany(db, OWNER, ids)
    expect(docs.get(`sent:${MAIL}`)!.chunks[0].content).toContain('To: golden@example.com')
    expect(docs.get(`inbox:${MAIL}`)!.metadata).toMatchObject({ mailbox: 'inbox', from: 'golden@example.com', thread_id: 't1' })
    db.rows('inbox_messages')[0].is_stale = true
    expect((await source.loadMany(db, OWNER, [`inbox:${MAIL}`])).get(`inbox:${MAIL}`)).toBeNull()
    // Ids that are not uuids never reach the database.
    expect((await source.loadMany(db, OWNER, ['sent:not-a-uuid'])).get('sent:not-a-uuid')).toBeNull()
  })
})

describe('meeting people (KNW-006)', () => {
  it('TC-KNW-SRC-10: summary and transcript chunks name participants, action-item owners and people in the summary', async () => {
    const db = seed()
    db.rows('meeting_sessions')[0].participants = [{ name: 'Isaac Golden', email: 'igolden@college.edu' }, { name: null, email: 'dean@college.edu' }]
    db.rows('meeting_summaries')[0].summary_markdown = '## Key Points\n\n- Maria Lopez approved the budget\n- Launch moves to March'
    db.rows('meeting_action_items').push(
      { id: 'i2', meeting_id: MEETING, user_id: OWNER, owner_name: 'Sam Patel', owner_email: null, task: 'Email the board', due_at: '2026-11-10T17:00:00Z', status: 'open', created_at: '2026-11-03T16:00:01Z' },
      { id: 'i1', meeting_id: MEETING, user_id: OWNER, owner_name: null, owner_email: 'ethan@example.com', task: 'Book the room', due_at: null, status: 'completed', created_at: '2026-11-03T16:00:00Z' },
      { id: 'i3', meeting_id: MEETING, user_id: OTHER, owner_name: 'Not Mine', owner_email: null, task: 'Hidden', due_at: null, status: 'open', created_at: '2026-11-03T16:00:00Z' },
    )
    const summary = (await new MeetingSummarySource().loadMany(db, OWNER, [MEETING])).get(MEETING)!
    expect(summary.metadata).toMatchObject({
      participants: [{ name: 'Isaac Golden', email: 'igolden@college.edu' }, { name: null, email: 'dean@college.edu' }],
      people: ['Isaac Golden', 'Sam Patel', 'Maria Lopez'],
    })
    const [header, ...rest] = summary.chunks[0].content.split('\n\n')
    expect(header).toBe([
      'Meeting summary: Budget approved for launch (2026-11-03)',
      'Participants: Isaac Golden <igolden@college.edu>, dean@college.edu',
      'People: Sam Patel, Maria Lopez',
    ].join('\n'))
    expect(rest.join('\n\n')).toContain('Action items:\n- ethan@example.com: Book the room (completed)\n- Sam Patel: Email the board (due 2026-11-10)')
    expect(summary.chunks[0].content).not.toContain('Hidden')

    const transcript = (await new MeetingTranscriptSource().loadMany(db, OWNER, [MEETING])).get(MEETING)!
    expect(transcript.metadata).toMatchObject({ people: ['Isaac Golden', 'Sam Patel', 'Maria Lopez'] })
    expect(transcript.chunks[0].content.split('\n\n')[0]).toContain('People: Sam Patel, Maria Lopez')
  })

  it('TC-KNW-SRC-11: a meeting nobody is known for keeps the plain header and no people metadata', async () => {
    const summary = (await new MeetingSummarySource().loadMany(seed(), OWNER, [MEETING])).get(MEETING)!
    expect(summary.chunks[0].content.split('\n\n')[0]).toBe('Meeting summary: Budget approved for launch (2026-11-03)')
    expect(summary.metadata).not.toHaveProperty('people')
    expect(summary.metadata).not.toHaveProperty('participants')
  })
})

describe('action items in batch indexing (KNW-006)', () => {
  it('TC-KNW-SRC-12: every action item survives when the API caps responses below the batch total', async () => {
    const db = seed()
    const second = 'dddddddd-dddd-4ddd-8ddd-ddddddddddde'
    db.rows('meeting_sessions').push({ id: second, user_id: OWNER, title: 'Meeting 11/4/2026', started_at: '2026-11-04T15:00:00Z', deleted_at: null })
    db.rows('meeting_summaries').push({ meeting_id: second, user_id: OWNER, headline: 'Second', summary_markdown: 'Planning', decisions: [], risks: [] })
    for (const [meetingId, prefix] of [[MEETING, 'a'], [second, 'b']] as const) {
      for (let i = 0; i < 4; i += 1) {
        db.rows('meeting_action_items').push({ id: `${prefix}${i}`, meeting_id: meetingId, user_id: OWNER, owner_name: `Owner ${prefix.toUpperCase()}${i}`, owner_email: null, task: `Task ${prefix}${i}`, due_at: null, status: 'open', created_at: `2026-11-03T16:00:0${i}Z` })
      }
    }
    db.maxRows = 3
    const docs = await new MeetingSummarySource().loadMany(db, OWNER, [MEETING, second])
    for (const [meetingId, prefix] of [[MEETING, 'a'], [second, 'b']] as const) {
      const content = docs.get(meetingId)!.chunks.map((chunk) => chunk.content).join('\n')
      for (let i = 0; i < 4; i += 1) expect(content, `${prefix}${i}`).toContain(`Task ${prefix}${i}`)
    }
  })
})

describe('selectAll (KNW-005)', () => {
  it('TC-KNW-SRC-07: reads every row when the API caps responses below the page size', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`)
    const db = new FakeDb({ notes: ids.map((id) => ({ id, user_id: OWNER, deleted_at: null })) })
    db.maxRows = 100
    const rows = await selectAll<{ id: string }>((from, to) => db.from('notes').select('id').eq('user_id', OWNER).order('id').range(from, to))
    expect(rows.map((row) => row.id)).toEqual(ids)
    expect(await new NoteSource().listSourceIds(db, OWNER)).toHaveLength(250)
  })
})

describe('calendar event access (KNW-001, security)', () => {
  const CAL_OWNED = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a'
  const CAL_MEMBER = '0b0b0b0b-0b0b-4b0b-8b0b-0b0b0b0b0b0b'
  const CAL_LEFT = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c'
  const CAL_PENDING = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d'
  const ids = {
    personal: '10000000-0000-4000-8000-000000000001',
    owned: '10000000-0000-4000-8000-000000000002',
    member: '10000000-0000-4000-8000-000000000003',
    left: '10000000-0000-4000-8000-000000000004',
    pending: '10000000-0000-4000-8000-000000000005',
  }
  function calendarDb() {
    const event = (id: string, calendar: string | null) => ({
      id, user_id: OWNER, title: `Event ${id.slice(-1)}`, description: null, location: null,
      start_time: '2026-11-03T15:00:00Z', end_time: '2026-11-03T16:00:00Z', status: 'confirmed', all_day: false, kind: 'event', shared_calendar_id: calendar,
    })
    return new FakeDb({
      user_events: [
        event(ids.personal, null), event(ids.owned, CAL_OWNED), event(ids.member, CAL_MEMBER),
        event(ids.left, CAL_LEFT), event(ids.pending, CAL_PENDING),
      ],
      shared_calendars: [
        { id: CAL_OWNED, owner_id: OWNER }, { id: CAL_MEMBER, owner_id: OTHER },
        { id: CAL_LEFT, owner_id: OTHER }, { id: CAL_PENDING, owner_id: OTHER },
      ],
      shared_calendar_members: [
        { calendar_id: CAL_MEMBER, user_id: OWNER, role: 'editor', accepted_at: '2026-10-01T00:00:00Z' },
        { calendar_id: CAL_PENDING, user_id: OWNER, role: 'viewer', accepted_at: null },
        // CAL_LEFT: the owner created an event there, then left the calendar.
      ],
    })
  }

  it('TC-KNW-SRC-08: only events the owner can currently read are indexed (matches lib/sharedCalendars/access.ts)', async () => {
    const db = calendarDb()
    const source = new CalendarEventSource()
    const docs = await source.loadMany(db, OWNER, Object.values(ids))
    expect(docs.get(ids.personal)).not.toBeNull()
    expect(docs.get(ids.owned)).not.toBeNull()
    expect(docs.get(ids.member)).not.toBeNull()
    expect(docs.get(ids.left)).toBeNull()
    expect(docs.get(ids.pending)).toBeNull()
    expect((await source.listSourceIds(db, OWNER)).sort()).toEqual([ids.personal, ids.owned, ids.member].sort())
  })

  it('TC-KNW-SRC-09: leaving a shared calendar makes its events load as gone', async () => {
    const db = calendarDb()
    const source = new CalendarEventSource()
    expect((await source.loadMany(db, OWNER, [ids.member])).get(ids.member)).not.toBeNull()
    db.tables.shared_calendar_members = []
    expect((await source.loadMany(db, OWNER, [ids.member])).get(ids.member)).toBeNull()
  })
})

describe('live lecture notes in the meeting summary document (MTG-028)', () => {
  const NOTES_ONLY = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  function withNotes() {
    const db = seed()
    db.rows('meeting_sessions').push({ id: NOTES_ONLY, user_id: OWNER, title: 'CS 101 lecture', started_at: '2026-11-04T15:00:00Z', deleted_at: null })
    db.tables.meeting_live_insights = [
      { id: 'n1', meeting_id: MEETING, user_id: OWNER, kind: 'question', text: 'What is the launch budget?', answer: 'Forty thousand dollars.', transcript_ms: 5_000, created_at: '2026-11-03T15:01:00Z' },
      { id: 'n2', meeting_id: MEETING, user_id: OWNER, kind: 'topic', text: 'Launch timeline', answer: null, transcript_ms: 1_000, created_at: '2026-11-03T15:00:30Z' },
      { id: 'n3', meeting_id: MEETING, user_id: OTHER, kind: 'insight', text: 'Not mine', answer: null, transcript_ms: 0, created_at: '2026-11-03T15:00:00Z' },
      { id: 'n4', meeting_id: NOTES_ONLY, user_id: OWNER, kind: 'insight', text: 'Karnaugh maps group adjacent ones', answer: null, transcript_ms: 2_000, created_at: '2026-11-04T15:02:00Z' },
    ]
    return db
  }

  it('TC-MTG-LN-11: questions with answers, key topics and insights are appended to the summary chunk; other owners stay out', async () => {
    const docs = await new MeetingSummarySource().loadMany(withNotes(), OWNER, [MEETING])
    const content = docs.get(MEETING)!.chunks.map((chunk) => chunk.content).join('\n')
    expect(content).toContain('Decisions:\n- Ship in March')
    expect(content).toContain('Lecture notes (captured live)\nQuestions:\n- What is the launch budget?\n  Answer: Forty thousand dollars.\nKey topics:\n- Launch timeline')
    expect(content).not.toContain('Not mine')
  })

  it('TC-MTG-LN-15: before the notes migration is applied, summaries still index and backfill lists them', async () => {
    const db = seed()
    db.failOn = { table: 'meeting_live_insights', op: 'select', message: 'relation "public.meeting_live_insights" does not exist' }
    const doc = (await new MeetingSummarySource().loadMany(db, OWNER, [MEETING])).get(MEETING)!
    expect(doc.chunks[0].content).toContain('Decisions:\n- Ship in March')
    expect(doc.chunks[0].content).not.toContain('Lecture notes')
    expect(await new MeetingSummarySource().listSourceIds(db, OWNER)).toEqual([MEETING])
    // Any other failure still surfaces.
    db.failOn = { table: 'meeting_live_insights', op: 'select', message: 'permission denied for table meeting_live_insights' }
    await expect(new MeetingSummarySource().loadMany(db, OWNER, [MEETING])).rejects.toThrow('permission denied')
  })

  it('TC-MTG-LN-12: a meeting with live notes but no summary yet is indexed and listed for backfill', async () => {
    const db = withNotes()
    const doc = (await new MeetingSummarySource().loadMany(db, OWNER, [NOTES_ONLY])).get(NOTES_ONLY)!
    expect(doc.title).toBe('CS 101 lecture')
    expect(doc.chunks[0].content).toContain('Insights:\n- Karnaugh maps group adjacent ones')
    expect((await new MeetingSummarySource().listSourceIds(db, OWNER)).sort()).toEqual([MEETING, NOTES_ONLY].sort())
    // Without notes or a summary there is nothing to index.
    db.tables.meeting_live_insights = []
    expect((await new MeetingSummarySource().loadMany(db, OWNER, [NOTES_ONLY])).get(NOTES_ONLY)).toBeNull()
  })
})
