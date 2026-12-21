import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { processMeetingSummary } from './summary'
import { processMeetingRecommendations } from './recommendations'
import { processMeetingActionItems } from './actionItems'
import {
  MEETING_ANALYST_PREAMBLE,
  buildMeetingAnalysisMessages,
  meetingTranscriptCacheKey,
  sharedTranscriptPrefixEnabled,
} from './transcriptPromptLayout'

vi.mock('@/lib/scheduling/commitEvent', () => ({ commitEvent: vi.fn() }))

// PERF-012: the summary, recommendations and action-item calls share one
// leading prefix (preamble + transcript) so OpenAI's prompt cache bills the
// transcript once, while every artifact keeps its own prompt, parser and writes.

const SEGMENTS = [
  { text: 'Advisor: Let us review your thesis timeline.' },
  { text: 'Student: I will send the literature review draft by 2026-12-01.' },
  { text: 'Advisor: Risk: the dataset access request is still pending. Decision: switch to the public dataset.' },
]

const REPLIES = {
  summary: JSON.stringify({
    kind: 'conversation',
    headline: 'Thesis timeline review',
    summary_markdown: '## Overview\n- Reviewed the thesis timeline.\n\n## Discussion\n- Dataset access is pending.\n\n## Next Steps\n- Send the literature review draft.',
    decisions: ['Switch to the public dataset'],
    risks: ['Dataset access request pending'],
    follow_up_email_draft: 'Hi,\n\nThanks for the meeting.\n\nBest,\n[Your name]',
  }),
  recommendations: JSON.stringify([
    { item_type: 'next_actions', text: 'Send the literature review draft', confidence: 0.9, rank: 0 },
    { item_type: 'questions', text: 'When will dataset access be granted?', confidence: 0.7, rank: 1 },
  ]),
  actionItems: JSON.stringify([
    { task: 'Send the literature review draft', owner_name: 'Student', owner_email: null, due_at: '2026-12-01', deliverable: 'Draft', confidence: 0.85 },
  ]),
}

type Write = { table: string; op: string; payload: unknown; filters: Array<[string, unknown]> }

function fakeDb() {
  const writes: Write[] = []
  const from = (table: string) => {
    const state: { op: string; payload: unknown; filters: Array<[string, unknown]> } = { op: 'select', payload: null, filters: [] }
    const result = () => {
      if (state.op !== 'select') {
        const payload = stripVolatile(state.payload)
        writes.push({ table, op: state.op, payload, filters: state.filters })
        return { data: null, error: null }
      }
      if (table === 'meeting_transcript_segments') return { data: SEGMENTS, error: null }
      if (table === 'meeting_sessions') return { data: { id: 'm1', title: 'Advising', metadata: null, started_at: null }, error: null }
      return { data: null, error: null }
    }
    const builder: any = {
      select: () => builder,
      eq: (column: string, value: unknown) => { state.filters.push([column, value]); return builder },
      order: () => builder,
      limit: () => builder,
      maybeSingle: () => Promise.resolve(result()),
      insert: (payload: unknown) => { state.op = 'insert'; state.payload = payload; return builder },
      upsert: (payload: unknown) => { state.op = 'upsert'; state.payload = payload; return builder },
      update: (payload: unknown) => { state.op = 'update'; state.payload = payload; return builder },
      delete: () => { state.op = 'delete'; return builder },
      then: (resolve: (value: unknown) => unknown, reject?: (error: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
    }
    return builder
  }
  return { db: { from } as any, writes }
}

function stripVolatile(payload: unknown): unknown {
  if (Array.isArray(payload)) return payload.map(stripVolatile)
  if (payload && typeof payload === 'object') {
    const { updated_at: _ignored, ...rest } = payload as Record<string, unknown>
    return rest
  }
  return payload
}

const fetchMock = vi.fn()

function replyFor(messages: Array<{ role: string; content: string }>): string {
  const text = messages.map((message) => message.content).join('\n')
  if (text.includes('extract action items')) return REPLIES.actionItems
  if (text.includes('extract recommendations')) return REPLIES.recommendations
  return REPLIES.summary
}

async function runAllThree() {
  const { db, writes } = fakeDb()
  await processMeetingSummary({ db, meetingId: 'm1', userId: 'u1', style: 'briefing' })
  await processMeetingRecommendations({ db, meetingId: 'm1', userId: 'u1' })
  await processMeetingActionItems({ db, meetingId: 'm1', userId: 'u1' })
  const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string))
  return { writes, bodies }
}

beforeEach(() => {
  vi.stubEnv('OPENAI_API_KEY', 'test-key')
  vi.stubEnv('OPENAI_BASE_URL', '')
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string)
    return new Response(JSON.stringify({ choices: [{ message: { content: replyFor(body.messages) } }] }), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fetchMock.mockReset()
})

describe('shared transcript prefix (PERF-012)', () => {
  it('TC-PERF-012-01: sends one identical leading prefix (preamble + transcript) in all three calls', async () => {
    const { bodies } = await runAllThree()
    expect(bodies).toHaveLength(3)
    const prefixes = bodies.map((body) => JSON.stringify(body.messages.slice(0, 2)))
    expect(new Set(prefixes).size).toBe(1)
    expect(bodies[0].messages[0]).toEqual({ role: 'system', content: MEETING_ANALYST_PREAMBLE })
    expect(bodies[0].messages[1].content).toContain(SEGMENTS.map((segment) => segment.text).join('\n'))
    // Only the trailing task message differs.
    expect(new Set(bodies.map((body) => body.messages[2].content)).size).toBe(3)
    expect(new Set(bodies.map((body) => body.prompt_cache_key)).size).toBe(1)
    expect(bodies[0].prompt_cache_key).toMatch(/^meeting-transcript:[0-9a-f]{32}$/)
  })

  it('TC-PERF-012-02: produces exactly the same DB writes as the old layout', async () => {
    const shared = await runAllThree()
    fetchMock.mockClear()
    vi.stubEnv('MEETINGS_SHARED_TRANSCRIPT_PREFIX', 'false')
    const legacy = await runAllThree()
    expect(shared.writes.length).toBeGreaterThan(0)
    expect(shared.writes).toEqual(legacy.writes)
    // The rollback really is the old layout: task as system, transcript as user.
    expect(legacy.bodies.every((body) => body.messages.length === 2 && body.messages[1].role === 'user')).toBe(true)
    expect(legacy.bodies.every((body) => !('prompt_cache_key' in body))).toBe(true)
    const summaryWrite = shared.writes.find((write) => write.table === 'meeting_summaries')
    expect(summaryWrite?.payload).toMatchObject({ headline: 'Thesis timeline review', decisions: ['Switch to the public dataset'] })
    expect(shared.writes.some((write) => write.table === 'meeting_recommendations' && write.op === 'insert')).toBe(true)
    expect(shared.writes.some((write) => write.table === 'meeting_action_items' && write.op === 'insert')).toBe(true)
  })

  it('TC-PERF-012-03: keeps each task prompt verbatim after the transcript', () => {
    const messages = buildMeetingAnalysisMessages('TASK PROMPT TEXT', 'transcript text', { sharedPrefix: true })
    expect(messages.map((message) => message.role)).toEqual(['system', 'user', 'system'])
    expect(messages[2].content.endsWith('TASK PROMPT TEXT')).toBe(true)
    expect(buildMeetingAnalysisMessages('TASK PROMPT TEXT', 'transcript text', { sharedPrefix: false })).toEqual([
      { role: 'system', content: 'TASK PROMPT TEXT' },
      { role: 'user', content: 'transcript text' },
    ])
  })

  it('TC-PERF-012-04: the kill switch only turns off on an explicit false', () => {
    expect(sharedTranscriptPrefixEnabled({})).toBe(true)
    expect(sharedTranscriptPrefixEnabled({ MEETINGS_SHARED_TRANSCRIPT_PREFIX: 'true' })).toBe(true)
    expect(sharedTranscriptPrefixEnabled({ MEETINGS_SHARED_TRANSCRIPT_PREFIX: ' FALSE ' })).toBe(false)
    expect(meetingTranscriptCacheKey('a')).toBe(meetingTranscriptCacheKey('a'))
    expect(meetingTranscriptCacheKey('a')).not.toBe(meetingTranscriptCacheKey('b'))
  })

  it('TC-PERF-012-05: does not send prompt_cache_key through a proxy base URL', async () => {
    vi.stubEnv('OPENAI_BASE_URL', 'https://proxy.example/v1')
    const { bodies } = await runAllThree()
    expect(bodies.every((body) => !('prompt_cache_key' in body))).toBe(true)
    expect(bodies[0].messages).toHaveLength(3)
  })
})
