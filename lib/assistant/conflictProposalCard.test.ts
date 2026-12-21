import { describe, expect, it } from 'vitest'
import { PICK_ANOTHER_TIME_MESSAGE, confirmAllRequestBody, readConflictProposalCard } from './conflictProposalCard'

describe('AST-019 Schedule anyway card (web chat + iPhone)', () => {
  it('TC-AST-019-04: a clashing proposal with a planned batch renders the card', () => {
    expect(readConflictProposalCard({
      stage: 'clarification',
      code: 'BATCH_PROPOSAL_CONFLICT',
      workflow_id: 'wf-1',
      conflict_override_available: true,
    })).toEqual({ workflowId: 'wf-1' })
  })

  it('TC-AST-019-05: no card without the planned batch (older server reply) or for other replies', () => {
    expect(readConflictProposalCard({ stage: 'clarification', code: 'BATCH_PROPOSAL_CONFLICT' })).toBeNull()
    expect(readConflictProposalCard({ stage: 'batch_proposal', workflow_id: 'wf-1' })).toBeNull()
    expect(readConflictProposalCard(null)).toBeNull()
  })

  it('TC-AST-019-06: Schedule anyway sends the override; a normal confirm does not', () => {
    expect(confirmAllRequestBody(true)).toEqual({ action: 'confirm_all', override_conflicts: true })
    expect(confirmAllRequestBody(false)).toEqual({ action: 'confirm_all' })
  })

  it('Pick another time asks the assistant for a time that does not overlap', () => {
    expect(PICK_ANOTHER_TIME_MESSAGE).toMatch(/doesn’t overlap/)
  })
})
