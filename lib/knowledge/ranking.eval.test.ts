import { describe, expect, it } from 'vitest'
import { KnowledgeIndexer } from './indexer'
import { analyzeQuery } from './queryAnalysis'
import { rankKnowledgeHits, searchKnowledge, type RpcChunk } from './search'
import { FakeDb, FakeEmbedder } from './testFakeDb'
import { fakeSearchRpc, installFakeSearchRpc, transcriptSegments } from './testSearchRpc'

/**
 * Ranking eval (KNW-007): a recording that says "golden visa" over and over
 * against the career-advising meeting with Isaac Golden. The fixtures run
 * through the real source adapters and indexer, then a stand-in for the
 * search_knowledge_chunks RPC that ranks like the SQL does — keyword rank
 * grows with term frequency, blended 0.3 with similarity — and that gives
 * the visa recording the HIGHER similarity, so the keyword/semantic blend
 * alone puts it first. The advising meeting must still rank first.
 */

const OWNER = '11111111-1111-4111-8111-111111111111'
const VISA = 'a0000000-0000-4000-8000-00000000000a'
const ADVISING = 'b0000000-0000-4000-8000-00000000000b'
const OTHER = 'c0000000-0000-4000-8000-00000000000c'

const SIMILARITY: Record<string, number> = { [VISA]: 0.46, [ADVISING]: 0.4, [OTHER]: 0.3 }

async function indexedDb() {
  const visaLines = Array.from({ length: 30 }, (_, i) => i % 3 === 0
    ? 'The golden visa needs a real estate investment, and the golden visa renewal is every two years.'
    : 'Portugal changed the golden visa rules, so the golden visa route through funds is what people use now.')
  const db = new FakeDb({
    meeting_sessions: [
      { id: VISA, user_id: OWNER, title: 'Recording 8/24/2026', started_at: '2026-08-24T18:18:32Z', deleted_at: null, participants: [] },
      { id: ADVISING, user_id: OWNER, title: 'Meeting 11/16/2026', started_at: '2026-11-16T18:43:43Z', deleted_at: null, participants: [] },
      { id: OTHER, user_id: OWNER, title: 'Study group', started_at: '2026-11-10T15:00:00Z', deleted_at: null, participants: [] },
    ],
    meeting_summaries: [
      {
        meeting_id: VISA, user_id: OWNER, headline: 'Residency by investment options',
        summary_markdown: 'Compared the golden visa programs in Portugal and Greece. The golden visa via funds is the cheapest route.',
        decisions: ['Shortlist two golden visa funds'], risks: [],
      },
      {
        meeting_id: ADVISING, user_id: OWNER, headline: 'Career advising: internships and next steps',
        summary_markdown: 'Isaac Golden reviewed the resume and recommended applying to summer internships early, '
          + 'reaching out to two alumni, and adding the robotics project to the resume.',
        decisions: ['Apply to at least five internships by December'], risks: [],
      },
      {
        meeting_id: OTHER, user_id: OWNER, headline: 'Exam prep', summary_markdown: 'Reviewed chapters 3 and 4.', decisions: [], risks: [],
      },
    ],
    meeting_action_items: [
      { id: 'ai-1', meeting_id: ADVISING, user_id: OWNER, owner_name: 'Ethan', owner_email: null, task: 'Send the updated resume to Isaac Golden', due_at: '2026-11-20T00:00:00Z', status: 'open', created_at: '2026-11-16T19:00:00Z' },
    ],
    meeting_transcript_segments: [
      ...transcriptSegments(OWNER, VISA, visaLines),
      ...transcriptSegments(OWNER, ADVISING, [
        "Hi, I'm Isaac Golden, I work in the career center.",
        'Let us look at your resume first and talk about internships.',
        'You should apply early, most summer programs fill by January.',
      ]),
      ...transcriptSegments(OWNER, OTHER, ['Chapter three covers recursion.']),
    ],
  })
  const indexer = new KnowledgeIndexer(db, new FakeEmbedder())
  for (const type of ['meeting_summary', 'meeting_transcript'] as const) await indexer.indexSources(OWNER, type, [VISA, ADVISING, OTHER])
  installFakeSearchRpc(db, SIMILARITY)
  return db
}

async function topMeeting(db: FakeDb, query: string) {
  const result = await searchKnowledge({ db, userId: OWNER, embedder: new FakeEmbedder(), params: { query, limit: 5 } })
  return result.results.map((hit) => hit.source_id)
}

describe('person ranking eval (KNW-007)', () => {
  it('TC-KNW-RANK-01: the fixture is adversarial — the SQL blend alone ranks the golden-visa recording first', async () => {
    const db = await indexedDb()
    for (const query of ['Golden', 'golden', 'Isaac Golden recommendations']) {
      expect(fakeSearchRpc(db, { match_user_id: OWNER, query_text: query, match_count: 30, max_per_source: 2 }, SIMILARITY)[0].source_id, query).toBe(VISA)
    }
  })

  it.each([
    'What did Golden say I should do',
    'What did Golden say I should do in my meeting with him?',
    'Golden',
    'Isaac Golden recommendations',
    'golden',
  ])('TC-KNW-RANK-02: "%s" ranks the Isaac Golden advising meeting first', async (query) => {
    const db = await indexedDb()
    const ids = await topMeeting(db, query)
    expect(ids[0]).toBe(ADVISING)
    // Its summary outranks every golden-visa chunk.
    expect(ids.indexOf(ADVISING)).toBeLessThan(ids.indexOf(VISA) === -1 ? Infinity : ids.indexOf(VISA))
  })

  it('TC-KNW-RANK-03: a question reaches keyword matching as its content words only', async () => {
    const db = await indexedDb()
    await topMeeting(db, 'What did Golden say I should do')
    const call = db.rpcCalls.find((entry) => entry.fn === 'search_knowledge_chunks')!
    expect(call.args.query_text).toBe('golden')
    // The embedding still sees the whole question.
    expect(call.args.query_embedding).toBe(`[${'What did Golden say I should do'.length},1,0]`)
  })

  it('TC-KNW-RANK-04: the advising meeting carries its people in metadata and chunk headers', async () => {
    const db = await indexedDb()
    const summary = db.rows('knowledge_chunks').find((row) => row.source_type === 'meeting_summary' && row.source_id === ADVISING)!
    expect(summary.metadata.people).toEqual(['Ethan', 'Isaac Golden'])
    expect(summary.content.split('\n\n')[0]).toContain('People: Ethan, Isaac Golden')
    expect(summary.content).toContain('Action items:\n- Ethan: Send the updated resume to Isaac Golden (due 2026-11-20)')
    const transcriptChunk = db.rows('knowledge_chunks').find((row) => row.source_type === 'meeting_transcript' && row.source_id === ADVISING)!
    expect(transcriptChunk.content.split('\n\n')[0]).toContain('People: Ethan, Isaac Golden')
    // Lowercase "golden visa" never becomes a person.
    const visa = db.rows('knowledge_chunks').find((row) => row.source_type === 'meeting_summary' && row.source_id === VISA)!
    expect(visa.metadata.people).toBeUndefined()
  })

  it('TC-KNW-RANK-05: topic queries that name nobody keep the SQL order', () => {
    const rows = [
      { id: '1', source_type: 'meeting_transcript', source_id: VISA, chunk_index: 0, content: 'h\n\nfunds', metadata: { title: 'x' }, occurred_at: null, similarity: 0.5, score: 0.6 },
      { id: '2', source_type: 'meeting_summary', source_id: ADVISING, chunk_index: 0, content: 'h\n\nfunds', metadata: { title: 'y', people: ['Isaac Golden'] }, occurred_at: null, similarity: 0.4, score: 0.5 },
    ] as RpcChunk[]
    expect(rankKnowledgeHits(rows, analyzeQuery('investment funds')).map((row) => row.id)).toEqual(['1', '2'])
    expect(rankKnowledgeHits(rows, analyzeQuery('Budget review')).map((row) => row.id)).toEqual(['1', '2'])
    expect(rankKnowledgeHits(rows, analyzeQuery('what did golden say')).map((row) => row.id)).toEqual(['2', '1'])
  })
})
