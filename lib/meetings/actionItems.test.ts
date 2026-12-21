import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractActionItems, extractActionItemsRegex, createFollowUpEvents } from './actionItems'

vi.mock('./openai', () => ({
  callOpenAI: vi.fn(),
}))

vi.mock('@/lib/scheduling/commitEvent', () => ({
  commitEvent: vi.fn(),
}))

import { callOpenAI } from './openai'
import { commitEvent } from '@/lib/scheduling/commitEvent'

const mockCallOpenAI = vi.mocked(callOpenAI)
const mockCommitEvent = vi.mocked(commitEvent)

afterEach(() => {
  vi.clearAllMocks()
})

describe('meeting action-items', () => {
  it('TC-MTG-ACT-01: extracts action item fields from transcript lines via regex', () => {
    const items = extractActionItemsRegex(
      'Alice: Action item - send revised deck by 2026-03-07.\nBob: TODO finalize QA checklist by Friday.',
    )

    expect(items.length).toBeGreaterThan(0)
    expect(items[0].task.length).toBeGreaterThan(0)
    expect(items[0].confidence).toBeGreaterThan(0)
  })

  it('TC-MTG-ACT-02: saves extracted action items', async () => {
    mockCallOpenAI.mockResolvedValue(null) // force regex fallback

    const segOrder = vi.fn(() =>
      Promise.resolve({
        data: [{ text: 'Alice: Action item - ship release notes by 2026-03-10.' }],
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

    const from = vi.fn((table: string) => {
      if (table === 'meeting_transcript_segments') return { select: segSelect }
      return { delete: deleteFn, insert }
    })

    const { processMeetingActionItems } = await import('./actionItems')
    await processMeetingActionItems({ db: { from } as any, meetingId: 'm1', userId: 'u1' })

    expect(deleteFn).toHaveBeenCalledTimes(1)
    expect(insert).toHaveBeenCalledTimes(1)
  })

  it('TC-MTG-ACT-03: propagates insert errors', async () => {
    mockCallOpenAI.mockResolvedValue(null)

    const segOrder = vi.fn(() =>
      Promise.resolve({
        data: [{ text: 'Alice: Action item - send docs by tomorrow.' }],
        error: null,
      }),
    )
    const segEqUser = vi.fn(() => ({ order: segOrder }))
    const segEqMeeting = vi.fn(() => ({ eq: segEqUser }))
    const segSelect = vi.fn(() => ({ eq: segEqMeeting }))
    const delEqUser = vi.fn(() => Promise.resolve({ error: null }))
    const delEqMeeting = vi.fn(() => ({ eq: delEqUser }))
    const deleteFn = vi.fn(() => ({ eq: delEqMeeting }))
    const insert = vi.fn(() => Promise.resolve({ error: { message: 'action insert failed' } }))

    const from = vi.fn((table: string) => {
      if (table === 'meeting_transcript_segments') return { select: segSelect }
      return { delete: deleteFn, insert }
    })

    const { processMeetingActionItems } = await import('./actionItems')
    await expect(
      processMeetingActionItems({ db: { from } as any, meetingId: 'm1', userId: 'u1' }),
    ).rejects.toThrow('action insert failed')
  })

  it('TC-MTG-ACT-04: uses LLM response when valid JSON returned', async () => {
    const llmItems = [
      { task: 'Update API docs', owner_name: 'Alice', owner_email: 'alice@test.com', due_at: '2026-03-20T00:00:00.000Z', deliverable: 'API reference', confidence: 0.95 },
      { task: 'Review PR', owner_name: null, due_at: null, confidence: 0.8 },
    ]
    mockCallOpenAI.mockResolvedValue(JSON.stringify(llmItems))

    const result = await extractActionItems('some transcript')

    expect(result).toHaveLength(2)
    expect(result[0].owner_name).toBe('Alice')
    expect(result[0].deliverable).toBe('API reference')
    expect(result[1].owner_email).toBeNull()
  })

  it('TC-MTG-ACT-05: falls back to regex on LLM failure', async () => {
    mockCallOpenAI.mockResolvedValue('not json')

    const result = await extractActionItems('Bob: Action item - deploy hotfix by 2026-03-15')

    expect(result.length).toBeGreaterThan(0)
    expect(result[0].task).toContain('Action item')
  })
})

describe('createFollowUpEvents', () => {
  it('TC-FOLLOW-01: creates calendar events for action items with due dates', async () => {
    mockCommitEvent.mockResolvedValue({ success: true, eventId: 'e1', event: {} as any, auditError: null, conferencing: { type: 'none' } } as any)

    const items = [
      { task: 'Write report', owner_name: 'Alice', owner_email: null, due_at: '2026-03-20T00:00:00.000Z', deliverable: 'Quarterly report', confidence: 0.9 },
      { task: 'Review code', owner_name: 'Bob', owner_email: null, due_at: null, deliverable: null, confidence: 0.8 },
    ]

    const results = await createFollowUpEvents({} as any, 'u1', items)

    expect(results).toHaveLength(1)
    expect(mockCommitEvent).toHaveBeenCalledTimes(1)
    expect(mockCommitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      userId: 'u1',
      title: 'Write report',
      source: 'meeting',
      force: true,
      description: 'Deliverable: Quarterly report',
    }))
  })

  it('TC-FOLLOW-02: skips all items when none have due dates', async () => {
    const items = [
      { task: 'Discuss', owner_name: null, owner_email: null, due_at: null, deliverable: null, confidence: 0.5 },
    ]

    const results = await createFollowUpEvents({} as any, 'u1', items)

    expect(results).toHaveLength(0)
    expect(mockCommitEvent).not.toHaveBeenCalled()
  })

  it('TC-FOLLOW-03: sets 30-minute duration for follow-up events', async () => {
    mockCommitEvent.mockResolvedValue({ success: true, eventId: 'e1', event: {} as any, auditError: null, conferencing: { type: 'none' } } as any)

    const items = [
      { task: 'Sync meeting', owner_name: null, owner_email: null, due_at: '2026-04-01T10:00:00.000Z', deliverable: null, confidence: 0.9 },
    ]

    await createFollowUpEvents({} as any, 'u1', items)

    const payload = mockCommitEvent.mock.calls[0][1]
    const start = new Date(payload.start_time).getTime()
    const end = new Date(payload.end_time).getTime()
    expect(end - start).toBe(30 * 60 * 1000)
  })
})
