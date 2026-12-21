import { describe, expect, it } from 'vitest'
import { describePausedWorkflow, looksLikeWorkflowConflictQuestion } from './statusMessages'

describe('workflow status messages', () => {
  it('recognizes an explicit conflict follow-up without intercepting ordinary scheduling', () => {
    expect(looksLikeWorkflowConflictQuestion('what schedule conflicts are there')).toBe(true)
    expect(looksLikeWorkflowConflictQuestion('Why is there a conflict?')).toBe(true)
    expect(looksLikeWorkflowConflictQuestion('Schedule dinner tomorrow')).toBe(false)
  })

  it('reports the real conflict and states that later events were not created', () => {
    const awaitingStep = {
      action: 'create_event',
      status: 'awaiting_conflict_resolution',
      params: {
        title: 'Brightline to Orlando',
        date: '2026-10-16',
        timezone: 'America/New_York',
      },
      result: {
        conflicts: [{
          title: 'Exam 2',
          start_time: '2026-10-16T22:00:00Z',
          end_time: '2026-10-16T23:00:00Z',
        }],
        suggestedTime: { display: '7:00 PM–8:00 PM' },
      },
    }
    const message = describePausedWorkflow([
      awaitingStep,
      { action: 'create_event', status: 'pending' },
      { action: 'create_event', status: 'pending' },
    ], awaitingStep)

    expect(message).toContain('Brightline to Orlando')
    expect(message).toContain('“Exam 2” (6:00 PM–7:00 PM)')
    expect(message).toContain('not created any events')
    expect(message).toContain('2 later events remain queued')
    expect(message).toContain('7:00 PM–8:00 PM')
  })
})
