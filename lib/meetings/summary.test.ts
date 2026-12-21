import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildStructuredSummary, buildStructuredSummaryRegex, processMeetingSummary } from './summary'

vi.mock('./openai', () => ({
  callOpenAI: vi.fn(),
}))

import { callOpenAI } from './openai'

const mockCallOpenAI = vi.mocked(callOpenAI)

afterEach(() => {
  vi.clearAllMocks()
})

describe('meetings summary', () => {
  it('TC-MTG-SUM-01: builds structured summary fields from transcript via regex fallback', () => {
    const output = buildStructuredSummaryRegex(
      'Alice: Decision: use OAuth.\nBob: Risk: token expiry bug.\nAlice: We agreed to launch beta.',
    )

    expect(output.headline.length).toBeGreaterThan(0)
    expect(output.summary_markdown).toContain('## Key Concepts')
    expect(output.summary_markdown).toContain('## Worked Examples')
    expect(output.summary_markdown).toContain('## Quick Checks')
    expect(output.decisions.length).toBeGreaterThan(0)
    expect(output.risks.length).toBeGreaterThan(0)
    expect(output).not.toHaveProperty('follow_up_email_draft')
  })

  it('TC-MTG-SUM-02: processes and persists meeting summary with ready status', async () => {
    mockCallOpenAI.mockResolvedValue(null) // force regex fallback

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const selectEqUser = vi.fn(() => ({ maybeSingle }))
    const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
    const select = vi.fn(() => ({ eq: selectEqMeeting }))
    const segOrder = vi.fn(() =>
      Promise.resolve({
        data: [
          { text: 'Decision: launch this week' },
          { text: 'Risk: pending infra migration' },
        ],
        error: null,
      }),
    )
    const segEqUser = vi.fn(() => ({ order: segOrder }))
    const segEqMeeting = vi.fn(() => ({ eq: segEqUser }))
    const segSelect = vi.fn(() => ({ eq: segEqMeeting }))
    const upsert = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))

    const from = vi.fn((table: string) => {
      if (table === 'meeting_sessions') {
        if (select.mock.calls.length === 0) return { select }
        return { update }
      }
      if (table === 'meeting_transcript_segments') return { select: segSelect }
      return { upsert }
    })

    await processMeetingSummary({
      db: { from } as any,
      meetingId: 'm1',
      userId: 'u1',
      style: 'briefing',
    })

    expect(upsert).toHaveBeenCalledTimes(1)
    expect((upsert.mock.calls[0] as unknown[])[0]).not.toHaveProperty('follow_up_email_draft')
    expect(update).toHaveBeenCalledWith({ summary_status: 'ready' })
  })

  it('TC-MTG-SUM-03: marks summary failed when no transcript text is available', async () => {
    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const selectEqUser = vi.fn(() => ({ maybeSingle }))
    const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
    const select = vi.fn(() => ({ eq: selectEqMeeting }))
    const segOrder = vi.fn(() => Promise.resolve({ data: [], error: null }))
    const segEqUser = vi.fn(() => ({ order: segOrder }))
    const segEqMeeting = vi.fn(() => ({ eq: segEqUser }))
    const segSelect = vi.fn(() => ({ eq: segEqMeeting }))
    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))

    const from = vi.fn((table: string) => {
      if (table === 'meeting_sessions') {
        if (select.mock.calls.length === 0) return { select }
        return { update }
      }
      if (table === 'meeting_transcript_segments') return { select: segSelect }
      return { upsert: vi.fn() }
    })

    await processMeetingSummary({ db: { from } as any, meetingId: 'm1', userId: 'u1' })

    expect(update).toHaveBeenCalledWith({ summary_status: 'failed' })
  })

  it('TC-MTG-SUM-04: uses LLM response when valid JSON returned', async () => {
    const llmSummary = {
      headline: 'Sprint review summary',
      summary_markdown: '## Sprint\n- Completed auth',
      decisions: ['Ship auth module'],
      risks: ['API rate limits'],
      follow_up_email_draft: 'Hi team, summary attached.',
    }
    mockCallOpenAI.mockResolvedValue(JSON.stringify(llmSummary))

    const result = await buildStructuredSummary('some transcript text')

    expect(result.headline).toBe('Sprint review summary')
    expect(result.decisions).toEqual(['Ship auth module'])
    expect(result.risks).toEqual(['API rate limits'])
  })

  it('TC-MTG-SUM-05: falls back to regex when LLM returns invalid JSON', async () => {
    mockCallOpenAI.mockResolvedValue('not valid json {{{')

    const result = await buildStructuredSummary('Decision: ship it\nRisk: deadline tight')

    expect(result.decisions.length).toBeGreaterThan(0)
    expect(result.summary_markdown).toContain('## Key Concepts')
  })

  it('TC-MTG-SUM-06: repairs missing sections from transcript lines while ignoring logistics when content exists', () => {
    const output = buildStructuredSummaryRegex([
      'The March 18 lecture needs to be re-uploaded because of audio issues.',
      'Today we simplify Boolean algebra expressions.',
      'Map each table row into the diagram before reducing the expression.',
      'Group adjacent cells before writing the reduced form.',
    ].join('\n'))

    expect(output.summary_markdown).toContain('## Key Concepts')
    expect(output.summary_markdown).toContain('## Worked Examples')
    expect(output.summary_markdown).toContain('## Quick Checks')
    expect(output.summary_markdown).toContain('Today we simplify Boolean algebra expressions.')
    expect(output.summary_markdown).not.toContain('re-uploaded because of audio issues')
  })


  it('TC-MTG-SUM-07: a conversation summary keeps the model\'s own bullets, filed under the fixed sections', async () => {
    // Regression 1 (ACC-MTG-007): an advising conversation got its model summary
    // replaced by verbatim transcript lines because it lacked "## Worked Examples".
    // Regression 2 (ACC-MTG-030): the same kind of meeting then came back as
    // Overview / Discussion / Next Steps with no Key Concepts at all.
    const markdown = '## Overview\n- Career advising session about a music minor.\n\n## Discussion\n- Compared AI and music minors.\n\n## Next Steps\n- Ask the advisor about credits.'
    mockCallOpenAI.mockResolvedValue(JSON.stringify({
      kind: 'conversation',
      headline: 'Career advising on music and AI minors',
      summary_markdown: markdown,
      decisions: ['Compare minors'],
      risks: ['Graduation delay'],
      follow_up_email_draft: 'Hi Isaac,\n\nThanks for meeting.\n\nBest,\n[Your name]',
    }))

    const result = await buildStructuredSummary('So I am the career liaison for the College of Engineering. Tell me about your major.')

    expect(result.summary_markdown.startsWith('## Key Concepts\n- Career advising session about a music minor.')).toBe(true)
    expect(result.summary_markdown).toContain('- Compared AI and music minors.')
    expect(result.summary_markdown).toContain('- Ask the advisor about credits.')
    expect(result.summary_markdown).toContain('## Worked Examples')
    expect(result.summary_markdown).toContain('## Quick Checks')
    expect(result.summary_markdown).not.toContain('## Overview')
    expect(result.summary_markdown).not.toContain('How would you explain this point in your own words')
    expect(result.summary_markdown).not.toContain('career liaison for the College of Engineering')
    expect(result).not.toHaveProperty('kind')
  })

  it('TC-MTG-SUM-17: the prompt fixes one layout for every recording and no longer classifies lecture vs conversation', async () => {
    mockCallOpenAI.mockResolvedValue(null)
    await buildStructuredSummary('transcript')
    const systemPrompt = mockCallOpenAI.mock.calls[0][0] as string
    expect(systemPrompt).toContain('## Key Concepts')
    expect(systemPrompt).toContain('## Worked Examples')
    expect(systemPrompt).toContain('## Quick Checks')
    expect(systemPrompt).toContain('for every recording')
    expect(systemPrompt).not.toContain('## Overview')
    expect(systemPrompt).not.toContain('"kind"')
  })

  it('TC-MTG-SUM-08: accepts a model reply wrapped in markdown fences', async () => {
    mockCallOpenAI.mockResolvedValue('```json\n' + JSON.stringify({
      headline: 'Sprint review',
      summary_markdown: '## Overview\n- Done',
      decisions: [],
      risks: [],
      follow_up_email_draft: 'Hi',
    }) + '\n```')

    const result = await buildStructuredSummary('transcript')

    expect(result.headline).toBe('Sprint review')
    expect(result.summary_markdown.startsWith('## Key Concepts\n- Done')).toBe(true)
  })

  it('TC-MTG-SUM-09: falls back when the model summary is empty', async () => {
    mockCallOpenAI.mockResolvedValue(JSON.stringify({
      headline: 'x', summary_markdown: '   ', decisions: [], risks: [], follow_up_email_draft: 'Hi',
    }))

    const result = await buildStructuredSummary('Decision: ship it')

    expect(result.summary_markdown).toContain('## Key Concepts')
  })

  it('TC-MTG-SUM-10: the summary no longer writes a hidden follow-up email (MTG-030)', async () => {
    // Owner 2026-12-02: the AI email was saved but never shown, and Draft/Send
    // follow-up send the summary itself. "yes" to removing it.
    mockCallOpenAI.mockResolvedValue(JSON.stringify({
      headline: 'Advising session',
      summary_markdown: '## Key Concepts\n- A\n\n## Worked Examples\n- B\n\n## Quick Checks\n- C',
      decisions: [],
      risks: [],
    }))
    const result = await buildStructuredSummary('transcript')
    const systemPrompt = mockCallOpenAI.mock.calls[0][0] as string
    expect(systemPrompt).not.toContain('follow_up_email_draft')
    expect(systemPrompt).not.toMatch(/email/i)
    expect(result.headline).toBe('Advising session')
    expect(result).not.toHaveProperty('follow_up_email_draft')
  })
})

describe('meeting study cards hook (STD-009)', () => {
  function summaryDb(order: string[]) {
    const chain = (result: unknown) => {
      const node: any = { eq: () => node, order: () => Promise.resolve(result), maybeSingle: () => Promise.resolve(result) }
      return node
    }
    return {
      from: (table: string) => ({
        select: () => chain(table === 'meeting_sessions'
          ? { data: { id: 'm1' }, error: null }
          : { data: [{ text: 'Bayes: P(A|B) = P(B|A)P(A)/P(B)' }, { text: 'Priors matter.' }], error: null }),
        upsert: () => { order.push(`upsert:${table}`); return Promise.resolve({ error: null }) },
        update: (patch: any) => { order.push(`update:${patch.summary_status}`); return chain({ error: null }) },
      }),
    }
  }

  it('TC-STD-009-04 schedules study cards (not awaited) from the transcript after the summary is ready, and can be turned off', async () => {
    mockCallOpenAI.mockResolvedValue(null)
    const order: string[] = []
    const write = vi.fn(() => { order.push('cards') })
    await processMeetingSummary({ db: summaryDb(order) as any, meetingId: 'm1', userId: 'u1', studyCards: write })
    expect(write).toHaveBeenCalledWith({ meetingId: 'm1', userId: 'u1', transcript: 'Bayes: P(A|B) = P(B|A)P(A)/P(B)\nPriors matter.' })
    expect(order).toEqual(['upsert:meeting_summaries', 'update:ready', 'cards'])

    const off: string[] = []
    await processMeetingSummary({ db: summaryDb(off) as any, meetingId: 'm1', userId: 'u1', studyCards: null })
    expect(off).toEqual(['upsert:meeting_summaries', 'update:ready'])
  })
})
