import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  formatTranscriptMs,
  groupLectureNotes,
  insightKey,
  latestTranscriptMs,
  loadLectureNotes,
  persistLiveInsights,
  isMissingLiveInsightsTable,
  persistQuestionAnswer,
  renderLectureNotes,
  rowsFromInsights,
} from './lectureNotes'

const root = path.resolve(__dirname, '../..')

describe('lecture notes (MTG-028)', () => {
  it('TC-MTG-LN-01: an insights response becomes question/topic/insight rows with the transcript time, deduplicated', () => {
    const rows = rowsFromInsights({
      meetingId: 'm1',
      userId: 'u1',
      transcriptMs: 61_500.4,
      insights: {
        topics: ['Karnaugh maps', '  karnaugh   MAPS ', ''],
        action_items: ['- Group adjacent ones in powers of two'],
        questions: ['What is a K-map?', 'what is a k map', 42],
      },
    })
    expect(rows.map((row) => [row.kind, row.text, row.transcript_ms])).toEqual([
      ['question', 'What is a K-map?', 61_500],
      ['topic', 'Karnaugh maps', 61_500],
      ['insight', 'Group adjacent ones in powers of two', 61_500],
    ])
    expect(rows.every((row) => row.meeting_id === 'm1' && row.user_id === 'u1')).toBe(true)
    expect(rowsFromInsights({ meetingId: 'm', userId: 'u', insights: { questions: ['Q?'] }, transcriptMs: -5 })[0].transcript_ms).toBeNull()
    expect(insightKey('What is a K-map?')).toBe(insightKey('what is a karnaugh map'))
  })

  it('TC-MTG-LN-02: stored rows group in transcript order, near-duplicates collapse and keep a later answer', () => {
    const notes = groupLectureNotes([
      { kind: 'topic', text: 'Boolean algebra', answer: null, transcript_ms: 5_000 },
      { kind: 'question', text: 'What is a Karnaugh map used for?', answer: 'Simplifying Boolean expressions.', transcript_ms: 90_000 },
      { kind: 'question', text: 'What is a Karnaugh map?', answer: null, transcript_ms: 30_000 },
      { kind: 'insight', text: 'Minterms map to cells', answer: null, transcript_ms: null },
      { kind: 'answer', text: 'ignored', answer: null, transcript_ms: 1 },
    ])
    expect(notes.questions).toEqual([{ text: 'What is a Karnaugh map?', answer: 'Simplifying Boolean expressions.', transcript_ms: 30_000 }])
    expect(notes.topics).toEqual([{ text: 'Boolean algebra', transcript_ms: 5_000 }])
    expect(notes.insights).toEqual([{ text: 'Minterms map to cells', transcript_ms: null }])
  })

  it('TC-MTG-LN-03: the knowledge text lists questions with answers, key topics and insights', () => {
    expect(renderLectureNotes({ questions: [], topics: [], insights: [] })).toBe('')
    expect(renderLectureNotes({
      questions: [{ text: 'What is a K-map?', answer: 'A grid\nfor simplifying.', transcript_ms: 0 }],
      topics: [{ text: 'Boolean algebra', transcript_ms: 0 }],
      insights: [{ text: 'Adjacent cells differ by one bit', transcript_ms: 0 }],
    })).toBe([
      'Lecture notes (captured live)',
      'Questions:',
      '- What is a K-map?',
      '  Answer: A grid for simplifying.',
      'Key topics:',
      '- Boolean algebra',
      'Insights:',
      '- Adjacent cells differ by one bit',
    ].join('\n'))
    expect(formatTranscriptMs(65_000)).toBe('1:05')
    expect(formatTranscriptMs(3_725_000)).toBe('1:02:05')
    expect(latestTranscriptMs([{ started_at_ms: 4_000 }, { started_at_ms: 9_000 }, { started_at_ms: null }])).toBe(9_000)
    expect(latestTranscriptMs([])).toBeNull()
  })

  it('TC-MTG-LN-04: insights are upserted on the dedupe key without overwriting, and a storage error never throws', async () => {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const db = { from: vi.fn(() => ({ upsert })) }
    const rows = rowsFromInsights({ meetingId: 'm1', userId: 'u1', insights: { topics: ['Sets'] }, transcriptMs: 1 })
    expect(await persistLiveInsights(db, rows)).toEqual({ saved: 1, error: null })
    expect(db.from).toHaveBeenCalledWith('meeting_live_insights')
    expect(upsert).toHaveBeenCalledWith(rows, { onConflict: 'meeting_id,kind,normalized_key', ignoreDuplicates: true })
    expect(await persistLiveInsights(db, [])).toEqual({ saved: 0, error: null })
    const failing = { from: () => ({ upsert: () => { throw new Error('relation does not exist') } }) }
    expect(await persistLiveInsights(failing, rows)).toEqual({ saved: 0, error: 'relation does not exist' })
  })

  it('TC-MTG-LN-05: an answer updates the stored question (owner-scoped) or inserts it when the question was never shown', async () => {
    const calls: Array<[string, unknown]> = []
    const chain = (existing: { id: string } | null) => {
      const q: any = {
        select: () => q,
        eq: (column: string, value: unknown) => { calls.push([column, value]); return q },
        maybeSingle: async () => ({ data: existing, error: null }),
        update: (values: unknown) => { calls.push(['update', values]); return q },
        insert: async (values: unknown) => { calls.push(['insert', values]); return { error: null } },
        then: (resolve: any) => resolve({ error: null }),
      }
      return q
    }
    const now = new Date('2026-11-20T10:00:00Z')
    await persistQuestionAnswer({ from: () => chain({ id: 'row-1' }) }, { meetingId: 'm1', userId: 'u1', question: 'What is a K-map?', answer: ' A grid. ', now })
    expect(calls).toContainEqual(['update', { answer: 'A grid.', answered_at: now.toISOString(), updated_at: now.toISOString() }])
    expect(calls).toContainEqual(['user_id', 'u1'])
    expect(calls).toContainEqual(['normalized_key', insightKey('What is a K-map?')])
    calls.length = 0
    await persistQuestionAnswer({ from: () => chain(null) }, { meetingId: 'm1', userId: 'u1', question: 'Why does adjacency matter?', answer: 'Because.', transcriptMs: 12_000, now })
    expect(calls).toContainEqual(['insert', expect.objectContaining({ meeting_id: 'm1', user_id: 'u1', kind: 'question', text: 'Why does adjacency matter?', answer: 'Because.', transcript_ms: 12_000 })])
    // An empty answer stores nothing.
    const from = vi.fn()
    expect(await persistQuestionAnswer({ from }, { meetingId: 'm1', userId: 'u1', question: 'Q?', answer: '  ' })).toEqual({ error: null })
    expect(from).not.toHaveBeenCalled()
  })

  it('TC-MTG-LN-06: loading filters by owner and meeting and reads every page before grouping', async () => {
    const filters: Array<[string, unknown]> = []
    // 1,000 repeated wordings fill the first page; the answered question is on the second.
    const filler = Array.from({ length: 1000 }, (_, i) => ({ kind: 'topic', text: `Sets ${i % 2 ? 'again' : ''}`.trim(), answer: null, transcript_ms: i, created_at: null }))
    const pages = [filler, [{ kind: 'question', text: 'What is a power set?', answer: 'The set of all subsets.', transcript_ms: 5_000_000, created_at: null }], []]
    const ranges: Array<[number, number]> = []
    const q: any = {
      select: () => q,
      eq: (column: string, value: unknown) => { filters.push([column, value]); return q },
      order: () => q,
      range: async (from: number, to: number) => { ranges.push([from, to]); return { data: pages[ranges.length - 1], error: null } },
    }
    const notes = await loadLectureNotes({ from: () => q }, 'u1', 'm1')
    expect(filters.slice(0, 2)).toEqual([['user_id', 'u1'], ['meeting_id', 'm1']])
    expect(ranges).toEqual([[0, 999], [1000, 1999], [1001, 2000]])
    expect(notes.questions).toEqual([{ text: 'What is a power set?', answer: 'The set of all subsets.', transcript_ms: 5_000_000 }])
    expect(notes.topics.map((t) => t.text)).toEqual(['Sets', 'Sets again'])
    expect(isMissingLiveInsightsTable('relation "public.meeting_live_insights" does not exist')).toBe(true)
    expect(isMissingLiveInsightsTable("Could not find the table 'public.meeting_live_insights' in the schema cache")).toBe(true)
    expect(isMissingLiveInsightsTable('permission denied for table meeting_live_insights')).toBe(false)
  })

  it('TC-MTG-LN-14: distinct questions keep distinct keys and answers (order and math symbols matter)', async () => {
    expect(insightKey('What is P(rain|clouds)?')).not.toBe(insightKey('What is P(clouds|rain)?'))
    expect(insightKey('What is 2+3?')).not.toBe(insightKey('What is 2-3?'))
    expect(insightKey('Why does A cause B?')).not.toBe(insightKey('Why does B cause A?'))
    expect(insightKey('What is 3.5 squared?')).toBe('what is 3.5 squared')
    const rows = rowsFromInsights({ meetingId: 'm', userId: 'u', insights: { questions: ['What is P(rain|clouds)?', 'What is P(clouds|rain)?'] } })
    expect(rows).toHaveLength(2)
    const notes = groupLectureNotes([
      { kind: 'question', text: 'What is P(rain|clouds)?', answer: '0.6', transcript_ms: 1 },
      { kind: 'question', text: 'What is P(clouds|rain)?', answer: '0.3', transcript_ms: 2 },
      { kind: 'question', text: 'Why does A cause B?', answer: null, transcript_ms: 3 },
      { kind: 'question', text: 'Why does B cause A?', answer: null, transcript_ms: 4 },
    ])
    expect(notes.questions.map((q) => [q.text, q.answer])).toEqual([
      ['What is P(rain|clouds)?', '0.6'],
      ['What is P(clouds|rain)?', '0.3'],
      ['Why does A cause B?', null],
      ['Why does B cause A?', null],
    ])
    // The answer to the second question is looked up by its own key.
    const keys: unknown[] = []
    const q: any = {
      select: () => q,
      eq: (column: string, value: unknown) => { if (column === 'normalized_key') keys.push(value); return q },
      maybeSingle: async () => ({ data: null, error: null }),
      insert: async () => ({ error: null }),
    }
    await persistQuestionAnswer({ from: () => q }, { meetingId: 'm', userId: 'u', question: 'What is P(clouds|rain)?', answer: '0.3' })
    expect(keys).toEqual(['what is p(clouds|rain)'])
  })

  it('TC-MTG-LN-07: the live panel sends the transcript time with insight and ask requests; both routes persist', () => {
    const panel = readFileSync(path.join(root, 'src/components/meetings/LiveTranscriptPanel.tsx'), 'utf8')
    expect(panel.match(/transcript_ms: latestTranscriptMs\(segments\)/g)?.length).toBe(2)
    const insights = readFileSync(path.join(root, 'app/api/meetings/[meetingId]/insights/route.ts'), 'utf8')
    expect(insights).toMatch(/persistLiveInsights\(db, rowsFromInsights\(\{[\s\S]*?transcriptMs: body\?\.transcript_ms/)
    const ask = readFileSync(path.join(root, 'app/api/meetings/[meetingId]/ask/route.ts'), 'utf8')
    expect(ask).toMatch(/persistQuestionAnswer\(db, \{[\s\S]*?transcriptMs: body\.transcript_ms/)
  })

  it('TC-MTG-LN-08: the migration is additive, owner-only, deduplicated and re-indexes the meeting summary', () => {
    const sql = readFileSync(path.join(root, 'supabase/migrations/20261120150000_meeting_live_insights.sql'), 'utf8').replace(/\s+/g, ' ')
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.meeting_live_insights')
    expect(sql).toContain('CONSTRAINT meeting_live_insights_dedupe UNIQUE (meeting_id, kind, normalized_key)')
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY')
    expect(sql).toContain('REVOKE ALL ON public.meeting_live_insights FROM anon')
    expect(sql).toMatch(/owner_insert ON public\.meeting_live_insights FOR INSERT TO authenticated WITH CHECK \( user_id = auth\.uid\(\) AND EXISTS \(SELECT 1 FROM public\.meeting_sessions m WHERE m\.id = meeting_id AND m\.user_id = auth\.uid\(\)\)/)
    expect(sql).not.toMatch(/DROP TABLE|ALTER TABLE public\.(?!meeting_live_insights)/)
    expect(sql).toContain("'meeting_summary', changed.meeting_id::text")
  })
})
