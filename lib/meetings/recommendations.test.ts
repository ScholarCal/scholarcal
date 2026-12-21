import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractRecommendations, extractRecommendationsRegex, processMeetingRecommendations } from './recommendations'

vi.mock('./openai', () => ({
  callOpenAI: vi.fn(),
}))

import { callOpenAI } from './openai'

const mockCallOpenAI = vi.mocked(callOpenAI)

afterEach(() => {
  vi.clearAllMocks()
})

describe('meeting recommendations', () => {
  it('TC-MTG-REC-01: extracts questions, search queries, and next actions via regex', () => {
    const recs = extractRecommendationsRegex(
      'Should we cut scope?\nNeed to research OAuth refresh token rotation.\nNext action: Alice will share RFC tomorrow.',
      6,
    )

    expect(recs.some((x) => x.item_type === 'questions')).toBe(true)
    expect(recs.some((x) => x.item_type === 'search_queries')).toBe(true)
    expect(recs.some((x) => x.item_type === 'next_actions')).toBe(true)
  })

  it('TC-MTG-REC-02: persists recommendations and marks ready', async () => {
    mockCallOpenAI.mockResolvedValue(null) // force regex fallback

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const selectEqUser = vi.fn(() => ({ maybeSingle }))
    const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
    const select = vi.fn(() => ({ eq: selectEqMeeting }))
    const segOrder = vi.fn(() =>
      Promise.resolve({
        data: [{ text: 'Should we de-risk rollout?' }, { text: 'Need to research Redis failover patterns.' }],
        error: null,
      }),
    )
    const segEqUser = vi.fn(() => ({ order: segOrder }))
    const segEqMeeting = vi.fn(() => ({ eq: segEqUser }))
    const segSelect = vi.fn(() => ({ eq: segEqMeeting }))
    const delEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const delEqMeeting = vi.fn(() => ({ eq: delEqUser }))
    const deleteFn = vi.fn(() => ({ eq: delEqMeeting }))
    const insert = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))

    const from = vi.fn((table: string) => {
      if (table === 'meeting_sessions') {
        if (select.mock.calls.length === 0) return { select }
        return { update }
      }
      if (table === 'meeting_transcript_segments') return { select: segSelect }
      return { delete: deleteFn, insert }
    })

    await processMeetingRecommendations({ db: { from } as any, meetingId: 'm1', userId: 'u1' })

    expect(insert).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith({ recommendations_status: 'ready' })
  })

  it('TC-MTG-REC-03: marks failed when recommendation insert fails', async () => {
    mockCallOpenAI.mockResolvedValue(null)

    const maybeSingle = vi.fn(() => Promise.resolve({ data: { id: 'm1' }, error: null }))
    const selectEqUser = vi.fn(() => ({ maybeSingle }))
    const selectEqMeeting = vi.fn(() => ({ eq: selectEqUser }))
    const select = vi.fn(() => ({ eq: selectEqMeeting }))
    const segOrder = vi.fn(() => Promise.resolve({ data: [{ text: 'Should we delay?' }], error: null }))
    const segEqUser = vi.fn(() => ({ order: segOrder }))
    const segEqMeeting = vi.fn(() => ({ eq: segEqUser }))
    const segSelect = vi.fn(() => ({ eq: segEqMeeting }))
    const delEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const delEqMeeting = vi.fn(() => ({ eq: delEqUser }))
    const deleteFn = vi.fn(() => ({ eq: delEqMeeting }))
    const insert = vi.fn(() => Promise.resolve({ error: { message: 'insert failure' } }))
    const updateEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const updateEqMeeting = vi.fn(() => ({ eq: updateEqUser }))
    const update = vi.fn(() => ({ eq: updateEqMeeting }))

    const from = vi.fn((table: string) => {
      if (table === 'meeting_sessions') {
        if (select.mock.calls.length === 0) return { select }
        return { update }
      }
      if (table === 'meeting_transcript_segments') return { select: segSelect }
      return { delete: deleteFn, insert }
    })

    await expect(
      processMeetingRecommendations({ db: { from } as any, meetingId: 'm1', userId: 'u1' }),
    ).rejects.toThrow('insert failure')

    expect(update).toHaveBeenCalledWith({ recommendations_status: 'failed' })
  })

  it('TC-MTG-REC-04: uses LLM response when valid JSON array returned', async () => {
    const llmRecs = [
      { item_type: 'questions', text: 'What about caching?', confidence: 0.9, rank: 0 },
      { item_type: 'next_actions', text: 'Set up Redis cluster', confidence: 0.85, rank: 1 },
    ]
    mockCallOpenAI.mockResolvedValue(JSON.stringify(llmRecs))

    const result = await extractRecommendations('some transcript', 10)

    expect(result).toHaveLength(2)
    expect(result[0].item_type).toBe('questions')
    expect(result[0].confidence).toBe(0.9)
  })

  it('TC-MTG-REC-05: falls back to regex on invalid LLM response', async () => {
    mockCallOpenAI.mockResolvedValue('[{"bad": "schema"}]')

    const result = await extractRecommendations('Should we delay launch?', 8)

    expect(result.some((r) => r.item_type === 'questions')).toBe(true)
  })
})
