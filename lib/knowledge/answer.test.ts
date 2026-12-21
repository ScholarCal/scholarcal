import { describe, expect, it, vi } from 'vitest'
import {
  ANSWER_SYSTEM_PROMPT,
  KnowledgeAsker,
  NO_MATCH_REPLY,
  buildAnswerPrompt,
  directMatchScore,
  groupHitsByMeeting,
  parseDateHint,
  parseQuestion,
  parseQuestionRules,
  rankMeetingCandidates,
  validateAnswer,
  validateCitations,
  type MeetingEvidence,
} from './answer'
import { KnowledgeIndexer } from './indexer'
import { extractPersonNames, mergePeople } from './people'
import { analyzeQuery } from './queryAnalysis'
import type { KnowledgeHit } from './search'
import { FakeDb, FakeEmbedder } from './testFakeDb'
import { installFakeSearchRpc, transcriptSegments } from './testSearchRpc'

const OWNER = '11111111-1111-4111-8111-111111111111'
const STRANGER = '99999999-9999-4999-8999-999999999999'
const NOV = 'b0000000-0000-4000-8000-00000000000b'
const OCT = 'b0000000-0000-4000-8000-0000000000bb'
const VISA = 'a0000000-0000-4000-8000-00000000000a'
const NOV_NOTE = 'e0000000-0000-4000-8000-00000000000e'
const NOW = new Date('2026-11-19T15:00:00Z')

describe('question parsing (API-014)', () => {
  it('TC-ASK-PARSE-01: strips question filler and keeps names as people', () => {
    expect(analyzeQuery('What did Golden say I should do').keywordQuery).toBe('golden')
    expect(analyzeQuery('What did Golden say I should do in my meeting with him?').keywords).toEqual(['golden'])
    expect(analyzeQuery('Golden').properNouns).toEqual(['Golden'])
    expect(analyzeQuery('Budget review').properNouns).toEqual([])
    expect(analyzeQuery('"golden visa" -portugal').keywordQuery).toBe('"golden visa" -portugal')
    expect(parseQuestionRules('What did Golden say I should do in my meeting with him?', NOW)).toMatchObject({ people: ['Golden'], topics: [] })
    expect(parseQuestionRules('Isaac Golden recommendations', NOW).people).toEqual(['Isaac Golden'])
    expect(parseQuestionRules('what did golden say i should do', NOW).people).toEqual(['golden'])
    expect(parseQuestionRules('notes from my meeting with sarah chen about the grant', NOW).people).toEqual(['sarah chen'])
    expect(parseQuestionRules('What did Golden say about internships?', NOW).topics).toEqual(['internships'])
  })

  it('TC-ASK-PARSE-02: explicit dates become a widened window; vague ones do not', () => {
    expect(parseDateHint('what did Golden say on Nov 16?', NOW)).toEqual({ since: '2026-11-15T00:00:00.000Z', until: '2026-11-18T00:00:00.000Z' })
    expect(parseDateHint('meeting on 11/16', NOW)?.since).toBe('2026-11-15T00:00:00.000Z')
    expect(parseDateHint('yesterday', NOW)?.since).toBe('2026-11-17T00:00:00.000Z')
    expect(parseDateHint('what did Golden say recently', NOW)).toBeNull()
    // A future month-day means last year's.
    expect(parseDateHint('Dec 3 meeting', NOW)?.since).toBe('2025-12-02T00:00:00.000Z')
  })

  it('TC-ASK-PARSE-03: the model is called only when the rules find no person in a long question', async () => {
    const complete = vi.fn(async () => '{"people":["isaac"],"topics":["internship","deadlines"]}')
    expect((await parseQuestion('What did Golden say I should do', complete, NOW)).usedModel).toBe(false)
    expect(complete).not.toHaveBeenCalled()
    const parsed = await parseQuestion('anything from isaac about internship applications and deadlines', complete, NOW)
    expect(complete).toHaveBeenCalledTimes(1)
    expect(parsed).toMatchObject({ people: ['isaac'], usedModel: true })
    expect(parsed.topics).toContain('deadlines')
    // A broken model reply keeps the rule parse.
    const broken = await parseQuestion('anything from isaac about internship applications and deadlines', async () => 'nope', NOW)
    expect(broken.people).toEqual([])
  })
})

describe('meeting people extraction (KNW-006)', () => {
  it('TC-KNW-PEOPLE-01: finds names in prose without turning things into people', () => {
    expect(extractPersonNames('Isaac Golden recommended applying early. Dr. Patel agreed.')).toEqual(expect.arrayContaining(['Isaac Golden', 'Patel']))
    expect(extractPersonNames('Golden suggested two alumni to contact.')).toEqual(['Golden'])
    expect(extractPersonNames('The golden visa rules changed. Golden Visa funds. ## Key Points\nNext Steps on Monday November 16')).toEqual([])
    expect(mergePeople(['Isaac Golden'], ['golden', 'Ethan', 'isaac golden'])).toEqual(['Isaac Golden', 'Ethan'])
  })
})

function hit(sourceType: KnowledgeHit['source_type'], sourceId: string, score: number, extra: Partial<KnowledgeHit> = {}): KnowledgeHit {
  return {
    source_type: sourceType, source_id: sourceId, chunk_index: 0, title: 't', snippet: 's', occurred_at: null,
    similarity: null, keyword_rank: null, score, metadata: {}, links: { api: null, app: null }, ...extra,
  }
}

describe('grouping and labelling (API-014)', () => {
  it('TC-ASK-GROUP-01: hits group by meeting (notes via meeting_id) and a named person keeps only meetings that record them', () => {
    const groups = groupHitsByMeeting([
      hit('meeting_transcript', VISA, 0.9),
      hit('meeting_summary', NOV, 0.5),
      hit('note', NOV_NOTE, 0.6, { metadata: { meeting_id: NOV } }),
      hit('note', 'loose-note', 0.7),
    ])
    expect([...groups.keys()]).toEqual([VISA, NOV])
    expect(groups.get(NOV)!.map((entry) => entry.score)).toEqual([0.6, 0.5])
    const ranked = rankMeetingCandidates(['Golden'], new Map([[NOV, 0.8], [OCT, 1]]), groups)
    expect(ranked.map((candidate) => candidate.meetingId)).toEqual([NOV, OCT])
    expect(directMatchScore(['Isaac Golden'], { title: null, participants: [{ name: null, email: 'isaac.golden@college.edu' }], peopleMetadata: [] })).toBe(1)
    expect(directMatchScore(['Golden'], { title: 'Golden visa call', participants: [], peopleMetadata: [] })).toBe(0.6)
  })

  it('TC-ASK-VALID-01: unknown citations are removed and clarify options must be real labels', () => {
    expect(validateCitations('He said apply early [M1]. Also network [M9]. See [M1, M7] and [M2;M1].', ['M1', 'M2'])).toEqual({
      reply: 'He said apply early [M1]. Also network. See [M1] and [M2, M1].',
      cited: ['M1', 'M2'],
    })
    expect(validateAnswer('not json', ['M1'])).toBeNull()
    expect(validateAnswer('{"reply": ""}', ['M1'])).toBeNull()
    expect(validateAnswer('```json\n{"reply":"Which one? [M1] [M2]","citations":[],"clarify":{"question":"Which meeting?","options":["M1","[M2]","M5"]}}\n```', ['M1', 'M2']))
      .toEqual({ reply: 'Which one? [M1] [M2]', cited: ['M1', 'M2'], clarify: { question: 'Which meeting?', options: ['M1', 'M2'] } })
    expect(validateAnswer('{"reply":"x [M1]","clarify":{"question":"?","options":["M1","M9"]}}', ['M1'])?.clarify).toBeNull()
  })

  it('TC-ASK-PROMPT-01: the prompt states the evidence-only, per-meeting and attribution rules', () => {
    const meeting = (ref: string, date: string): MeetingEvidence => ({
      ref, meetingId: ref, title: `Advising ${ref}`, startedAt: null, dateLabel: date, participants: [], people: ['Isaac Golden'],
      headline: null, summary: 'x'.repeat(100_000), decisions: [], actionItems: [], excerpts: ['y'.repeat(100_000)], appLink: '/meetings',
    })
    const prompt = buildAnswerPrompt('q', [meeting('M1', 'Mon, Nov 16, 2026'), meeting('M2', 'Tue, Oct 20, 2026')], 'Thu, Nov 19, 2026')
    expect(prompt.system).toBe(ANSWER_SYSTEM_PROMPT)
    expect(prompt.system).toContain('ONLY the evidence')
    expect(prompt.system).toContain('answer for each meeting separately, in date order')
    expect(prompt.system).toContain('Do not attribute a statement or quote to a named person unless the evidence text itself does')
    // ~12k tokens of evidence in total, however long the meetings are.
    expect(prompt.user.length).toBeLessThan(50_000)
  })
})

async function goldenDb() {
  const db = new FakeDb({
    meeting_sessions: [
      { id: NOV, user_id: OWNER, title: 'Meeting 11/16/2026', started_at: '2026-11-16T18:43:43Z', deleted_at: null, participants: [] },
      { id: OCT, user_id: OWNER, title: 'Office hours', started_at: '2026-10-20T15:00:00Z', deleted_at: null, participants: [{ name: 'Isaac Golden', email: 'igolden@college.edu' }] },
      { id: VISA, user_id: OWNER, title: 'Recording 8/24/2026', started_at: '2026-08-24T18:18:32Z', deleted_at: null, participants: [] },
    ],
    meeting_summaries: [
      { meeting_id: NOV, user_id: OWNER, headline: 'Career advising', summary_markdown: 'Isaac Golden recommended applying to summer internships early and contacting two alumni.', decisions: ['Apply to five internships by December'], risks: [] },
      { meeting_id: OCT, user_id: OWNER, headline: 'Course planning', summary_markdown: 'Discussed taking data structures in spring; Isaac Golden suggested a lighter load.', decisions: [], risks: [] },
      { meeting_id: VISA, user_id: OWNER, headline: 'Residency by investment', summary_markdown: 'Compared golden visa programs; the golden visa via funds is cheapest.', decisions: [], risks: [] },
    ],
    meeting_action_items: [
      { id: 'a1', meeting_id: NOV, user_id: OWNER, owner_name: 'Ethan', owner_email: null, task: 'Send resume to Isaac Golden', due_at: '2026-11-20T00:00:00Z', status: 'open', created_at: '2026-11-16T19:00:00Z' },
    ],
    meeting_transcript_segments: [
      ...transcriptSegments(OWNER, NOV, ["Hi, I'm Isaac Golden from the career center.", 'You should apply early, programs fill by January.']),
      ...transcriptSegments(OWNER, OCT, ['Take data structures in the spring.', 'Keep your load lighter next term.']),
      ...transcriptSegments(OWNER, VISA, Array.from({ length: 20 }, () => 'The golden visa through funds, the golden visa renewal.')),
    ],
    notes: [{ id: NOV_NOTE, user_id: OWNER, meeting_id: NOV, deleted_at: null, title: 'Career advising', plain_text: '' }],
    user_settings: [{ user_id: OWNER, timezone: 'America/New_York' }],
  })
  const indexer = new KnowledgeIndexer(db, new FakeEmbedder())
  for (const type of ['meeting_summary', 'meeting_transcript'] as const) await indexer.indexSources(OWNER, type, [NOV, OCT, VISA])
  installFakeSearchRpc(db, { [VISA]: 0.46, [NOV]: 0.4, [OCT]: 0.35 })
  return db
}

describe('KnowledgeAsker (API-014)', () => {
  it('TC-ASK-FLOW-01: two Golden meetings are both in the prompt, labelled by date; the visa recording is not', async () => {
    const db = await goldenDb()
    const complete = vi.fn(async (_system: string, user: string) => {
      expect(user).toContain('[M1] Mon, Nov 16, 2026 — Meeting 11/16/2026')
      expect(user).toContain('[M2] Tue, Oct 20, 2026 — Office hours')
      return JSON.stringify({
        reply: 'On Nov 16 [M1], Isaac Golden recommended applying to internships early. On Oct 20 [M2], he suggested a lighter load [M7].',
        citations: ['M1', 'M2'],
        clarify: null,
      })
    })
    const asker = new KnowledgeAsker({ db, embedder: new FakeEmbedder(), complete, now: () => NOW })
    const outcome = await asker.ask(OWNER, { question: 'What did Golden say I should do in my meeting with him?' })
    expect(complete).toHaveBeenCalledTimes(1)
    const [, user] = complete.mock.calls[0]
    expect(user).not.toContain('Residency by investment')
    expect(user).toContain('Participants: Isaac Golden <igolden@college.edu>')
    expect(user).toContain('- Ethan: Send resume to Isaac Golden (due 2026-11-20)')
    expect(user).toContain("I'm Isaac Golden from the career center.")
    expect(outcome.status).toBe('answered')
    expect(outcome.response.reply).toBe('On Nov 16 [M1], Isaac Golden recommended applying to internships early. On Oct 20 [M2], he suggested a lighter load.')
    expect(outcome.response.meetings).toEqual([
      { ref: 'M1', meeting_id: NOV, title: 'Meeting 11/16/2026', started_at: '2026-11-16T18:43:43Z', participants: [], app_link: `/notes/${NOV_NOTE}`, cited: true },
      { ref: 'M2', meeting_id: OCT, title: 'Office hours', started_at: '2026-10-20T15:00:00Z', participants: [{ name: 'Isaac Golden', email: 'igolden@college.edu' }], app_link: '/meetings', cited: true },
    ])
    expect(outcome.response.index_pending).toBe(false)
    expect(outcome.response.clarify).toBeUndefined()
  })

  it('TC-ASK-FLOW-02: an unparseable model reply falls back to the meeting list', async () => {
    const db = await goldenDb()
    const asker = new KnowledgeAsker({ db, embedder: new FakeEmbedder(), complete: async () => 'Sure! Here is my answer.', now: () => NOW })
    const outcome = await asker.ask(OWNER, { question: 'What did Golden say I should do?' })
    expect(outcome.status).toBe('fallback')
    expect(outcome.response.reply).toContain('[M1] Mon, Nov 16, 2026 — Meeting 11/16/2026')
    expect(outcome.response.meetings.map((meeting) => [meeting.ref, meeting.cited])).toEqual([['M1', false], ['M2', false]])
    // A model outage is a fallback too, never a thrown error.
    const down = new KnowledgeAsker({ db, embedder: new FakeEmbedder(), complete: async () => null, now: () => NOW })
    expect((await down.ask(OWNER, { question: 'What did Golden say I should do?' })).status).toBe('fallback')
  })

  it('TC-ASK-FLOW-03: clarify options map back to meetings', async () => {
    const db = await goldenDb()
    const complete = async () => JSON.stringify({
      reply: 'You met Golden twice: career advising [M1] and course planning [M2].',
      clarify: { question: 'Which meeting do you mean?', options: ['M1', 'M2'] },
    })
    const outcome = await new KnowledgeAsker({ db, embedder: new FakeEmbedder(), complete, now: () => NOW })
      .ask(OWNER, { question: 'What did Golden say?' })
    expect(outcome.response.clarify).toEqual({
      question: 'Which meeting do you mean?',
      options: [
        { ref: 'M1', meeting_id: NOV, label: 'Mon, Nov 16, 2026 — Meeting 11/16/2026' },
        { ref: 'M2', meeting_id: OCT, label: 'Tue, Oct 20, 2026 — Office hours' },
      ],
    })
  })

  it('TC-ASK-FLOW-04: nothing matching means no model call, and another owner sees nothing', async () => {
    const db = await goldenDb()
    const complete = vi.fn(async () => '{}')
    const asker = new KnowledgeAsker({ db, embedder: null, complete, now: () => NOW })
    const outcome = await asker.ask(STRANGER, { question: 'What did Golden say I should do?' })
    expect(outcome).toEqual({ status: 'no_match', response: { reply: NO_MATCH_REPLY, meetings: [], index_pending: false } })
    expect(complete).not.toHaveBeenCalled()
    await expect(asker.ask('', { question: 'x' })).rejects.toThrow(/owner/)
  })

  it('TC-ASK-FLOW-05: a date in the question narrows to that meeting; a date that matches nothing is dropped', async () => {
    const db = await goldenDb()
    const prompts: string[] = []
    const complete = async (_system: string, user: string) => {
      prompts.push(user)
      return '{"reply":"ok [M1]"}'
    }
    const asker = new KnowledgeAsker({ db, embedder: new FakeEmbedder(), complete, now: () => NOW })
    const narrowed = await asker.ask(OWNER, { question: 'What did Golden say on Oct 20?' })
    expect(narrowed.response.meetings.map((meeting) => meeting.meeting_id)).toEqual([OCT])
    const widened = await asker.ask(OWNER, { question: 'What did Golden say on Jan 3?' })
    expect(widened.response.meetings.map((meeting) => meeting.meeting_id)).toEqual([NOV, OCT])
  })
})

describe('Devin review fixes (API-014, KNW-006)', () => {
  it('TC-ASK-PARSE-04: an explicit year after a named date is honoured', () => {
    expect(parseDateHint('What did Golden say on Nov 16, 2025?', NOW)).toEqual({ since: '2025-11-15T00:00:00.000Z', until: '2025-11-18T00:00:00.000Z' })
    expect(parseDateHint('meeting on November 16th 2025', NOW)?.since).toBe('2025-11-15T00:00:00.000Z')
    // No year: still this year (or last year for a future month-day).
    expect(parseDateHint('Nov 16', NOW)?.since).toBe('2026-11-15T00:00:00.000Z')
    // A bare number after the day is not a year.
    expect(parseDateHint('Nov 16 at 3', NOW)?.since).toBe('2026-11-15T00:00:00.000Z')
  })

  it('TC-ASK-GROUP-02: a full name must match one participant or one people entry, not words split across two', () => {
    const split = { title: null, participants: [{ name: 'Isaac Newton', email: null }, { name: 'Alice Golden', email: null }], peopleMetadata: [] }
    expect(directMatchScore(['Isaac Golden'], split)).toBe(0)
    expect(directMatchScore(['Isaac Golden'], { title: null, participants: [], peopleMetadata: ['Isaac Newton', 'Alice Golden'] })).toBe(0)
    // One person's name plus their email local part still matches.
    expect(directMatchScore(['Isaac Golden'], { title: null, participants: [{ name: 'Isaac', email: 'golden@college.edu' }], peopleMetadata: [] })).toBe(1)
    expect(directMatchScore(['Isaac Golden'], { title: null, participants: [], peopleMetadata: ['Alice Golden', 'Isaac Golden'] })).toBe(0.8)
    expect(directMatchScore(['Golden'], split)).toBe(1)
  })

  it('TC-ASK-FLOW-06: matched owner notes and summary risks reach the answer prompt', async () => {
    const db = await goldenDb()
    db.rows('meeting_summaries').find((row) => row.meeting_id === NOV)!.risks = ['Missing the January internship deadlines']
    db.rows('notes')[0].plain_text = 'My own follow-up: Golden recommended contacting the robotics lab before Friday about a research position.'
    await new KnowledgeIndexer(db, new FakeEmbedder()).indexSources(OWNER, 'note', [NOV_NOTE])
    let user = ''
    const complete = vi.fn(async (_system: string, prompt: string) => {
      user = prompt
      return '{"reply":"Contact the robotics lab [M1]."}'
    })
    const outcome = await new KnowledgeAsker({ db, embedder: new FakeEmbedder(), complete, now: () => NOW })
      .ask(OWNER, { question: 'What did Golden say about the robotics lab?' })
    expect(outcome.status).toBe('answered')
    expect(user).toContain('Risks:\n- Missing the January internship deadlines')
    expect(user).toContain('contacting the robotics lab before Friday')
    // Linked notes can hold the owner's writing and auto-appended meeting
    // artifacts, so they are not presented as the owner's own words.
    expect(user).toMatch(/Notes linked to this meeting[^\n]*authorship[^\n]*not established[^\n]*:\n[\s\S]*robotics lab/)
    expect(user).not.toContain('written by the owner')
  })

  it('TC-ASK-FLOW-07: stalled model calls end within the ask deadline (fallback, call aborted)', async () => {
    const db = await goldenDb()
    const signals: AbortSignal[] = []
    const stall = vi.fn((_system: string, _user: string, options?: { signal?: AbortSignal }) => {
      if (options?.signal) signals.push(options.signal)
      return new Promise<string | null>(() => {})
    })
    const asker = new KnowledgeAsker({ db, embedder: new FakeEmbedder(), complete: stall, now: () => NOW, deadlineMs: 300 })
    const started = Date.now()
    const outcome = await asker.ask(OWNER, { question: 'What did Golden say I should do?' })
    expect(Date.now() - started).toBeLessThan(2_000)
    expect(outcome.status).toBe('fallback')
    expect(signals).toHaveLength(1)
    expect(signals[0].aborted).toBe(true)

    // A stalled parsing call only uses part of the budget, so the answer still runs.
    const calls: string[] = []
    const parseStalls = vi.fn((system: string, _user: string) => {
      calls.push(system.startsWith('Extract') ? 'parse' : 'answer')
      return system.startsWith('Extract') ? new Promise<string | null>(() => {}) : Promise.resolve('{"reply":"ok [M1]"}')
    })
    const second = await new KnowledgeAsker({ db, embedder: new FakeEmbedder(), complete: parseStalls, now: () => NOW, deadlineMs: 600 })
      .ask(OWNER, { question: 'anything about internship applications deadlines and alumni contacts' })
    expect(calls).toEqual(['parse', 'answer'])
    expect(second.status).toBe('answered')
  })
})
