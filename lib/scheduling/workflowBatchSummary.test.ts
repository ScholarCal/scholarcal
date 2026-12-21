import { describe, expect, it } from 'vitest'
import { summarizeCompletedWorkflowBatch } from './workflowBatchSummary'

describe('summarizeCompletedWorkflowBatch', () => {
  it('names the single event that was created', () => {
    const message = summarizeCompletedWorkflowBatch([
      { action: 'create_event', status: 'completed', params: { title: 'Pedagogy Assignment' } },
    ])
    expect(message).toBe('Done — “Pedagogy Assignment” is on your calendar.')
  })

  it('lists up to three titles for a small batch', () => {
    const message = summarizeCompletedWorkflowBatch([
      { action: 'create_event', status: 'completed', params: { title: 'A' } },
      { action: 'create_event', status: 'completed', params: { title: 'B' } },
    ])
    expect(message).toBe('Done — 2 calendar items are set: A, B.')
  })

  it('truncates a larger batch to a preview plus a count', () => {
    const message = summarizeCompletedWorkflowBatch([
      { action: 'create_event', status: 'completed', params: { title: 'A' } },
      { action: 'create_event', status: 'completed', params: { title: 'B' } },
      { action: 'create_event', status: 'completed', params: { title: 'C' } },
      { action: 'create_event', status: 'completed', params: { title: 'D' } },
    ])
    expect(message).toBe('Done — 4 calendar items are set: A, B, C, and 1 more.')
  })

  it('excludes steps that are not completed create_event actions', () => {
    const message = summarizeCompletedWorkflowBatch([
      { action: 'create_event', status: 'completed', params: { title: 'Kept' } },
      { action: 'create_event', status: 'failed', params: { title: 'Dropped' } },
      { action: 'send_email', status: 'completed', params: { title: 'Ignored' } },
    ])
    expect(message).toBe('Done — “Kept” is on your calendar.')
  })

  it('falls back to a generic message when nothing completed', () => {
    const message = summarizeCompletedWorkflowBatch([
      { action: 'create_event', status: 'failed', params: { title: 'Nope' } },
    ])
    expect(message).toBe('The schedule was processed. Review the calendar for details.')
  })
})
