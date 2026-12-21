import { describe, expect, it } from 'vitest'
import { batchStepWindow, describeBatchConflicts } from './batchProposalConflicts'

function step(id: string, title: string, date: string, start: string, end: string) {
  return {
    id,
    action: 'create_event',
    params: { title, date, start_time: start, end_time: end, timezone: 'America/New_York' },
  }
}

describe('describeBatchConflicts', () => {
  const session = batchStepWindow(step('s1', 'Pedagogy Session', '2026-10-19', '14:30', '15:20'))!
  const prep = batchStepWindow(step('s2', 'Pedagogy Prep', '2026-10-19', '15:00', '15:30'))!

  it('names the proposed item, its local time, and the overlapping event once', () => {
    const calculus = { provider: 'local', proposed_step_id: 's1', title: 'Methods of Calculus', start_time: '2026-10-19T19:00:00Z', end_time: '2026-10-19T19:50:00Z' }
    expect(describeBatchConflicts([calculus, { ...calculus }], [session])).toBe(
      '“Pedagogy Session” (Monday, October 19, 2:30 PM–3:20 PM) overlaps “Methods of Calculus” (3:00 PM–3:50 PM).',
    )
  })

  it('keeps Calendly titles private and labels untitled provider busy time', () => {
    const text = describeBatchConflicts([
      { provider: 'calendly', kind: 'calendly', proposed_step_id: 's1', title: 'Call with a customer', start: '2026-10-19T18:30:00Z', end: '2026-10-19T19:00:00Z' },
      { provider: 'google', proposed_step_id: 's1', calendar_id: 'primary', start: '2026-10-19T19:00:00Z', end: '2026-10-19T19:15:00Z' },
    ], [session])
    expect(text).not.toContain('customer')
    expect(text).toContain('a Calendly booking (2:30 PM–3:00 PM)')
    expect(text).toContain('a busy time on Google Calendar (3:00 PM–3:15 PM)')
  })

  it('explains an overlap between two items of the same request', () => {
    expect(describeBatchConflicts([
      { provider: 'proposal', proposed_step_id: 's2', conflicting_step_id: 's1', conflicting_title: 'Pedagogy Session' },
    ], [session, prep])).toBe(
      '“Pedagogy Prep” (Monday, October 19, 3:00 PM–3:30 PM) overlaps “Pedagogy Session” from this same request.',
    )
  })
})
