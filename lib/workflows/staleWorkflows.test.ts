import { describe, expect, it } from 'vitest'

import {
  DEFAULT_WORKFLOW_STALE_AFTER_MS,
  isUnfinishedStep,
  settleStaleWorkflow,
  type WorkflowState,
} from './staleWorkflows'

const NOW = new Date('2026-08-16T12:00:00Z')
const MARCH = '2026-03-26T09:43:20.883Z'

function workflow(overrides: Partial<WorkflowState> = {}): WorkflowState {
  return { id: 'wf-1', status: 'running', updated_at: MARCH, created_at: MARCH, ...overrides }
}

describe('workflows waiting on the user', () => {
  it('TC-STW-01: awaiting_confirmation is never settled, however old', () => {
    // The user's own open workflow from 2026-08-15 sits here. Failing it would
    // silently discard a decision he has not made yet.
    expect(settleStaleWorkflow(workflow({ status: 'awaiting_confirmation', updated_at: MARCH }), NOW)).toBeNull()
  })

  it('TC-STW-02: awaiting_conflict_resolution is never settled either', () => {
    expect(settleStaleWorkflow(workflow({ status: 'awaiting_conflict_resolution' }), NOW)).toBeNull()
  })
})

describe('workflows that already settled', () => {
  it('TC-STW-03: terminal statuses are left alone', () => {
    for (const status of ['completed', 'failed', 'cancelled']) {
      expect(settleStaleWorkflow(workflow({ status }), NOW)).toBeNull()
    }
  })
})

describe('workflows still plausibly running', () => {
  it('TC-STW-04: a run touched inside the window is left alone', () => {
    const recent = new Date(NOW.getTime() - (DEFAULT_WORKFLOW_STALE_AFTER_MS - 60_000)).toISOString()
    expect(settleStaleWorkflow(workflow({ updated_at: recent }), NOW)).toBeNull()
  })

  it('TC-STW-05: staleness is measured from the last write, not creation', () => {
    // A long workflow that is making progress writes as it goes.
    expect(settleStaleWorkflow(workflow({ created_at: MARCH, updated_at: NOW.toISOString() }), NOW)).toBeNull()
  })

  it('TC-STW-06: a row with no usable timestamp is left for a person', () => {
    expect(settleStaleWorkflow(workflow({ updated_at: null, created_at: null }), NOW)).toBeNull()
  })
})

describe('abandoned workflows', () => {
  it('TC-STW-07: a batch proposal remains open while it waits for Confirm All', () => {
    expect(settleStaleWorkflow(workflow({ status: 'planning' }), NOW)).toBeNull()
  })

  it('TC-STW-08: a run whose dispatcher stopped fails with that reason', () => {
    expect(settleStaleWorkflow(workflow({ status: 'running' }), NOW)).toMatchObject({
      status: 'failed',
      reason: 'dispatcher_stopped_mid_run',
    })
  })

  it('TC-STW-09: the settlement carries something the user can read', () => {
    // `workflows` has no error column, so the explanation has to reach the steps.
    const settlement = settleStaleWorkflow(workflow({ status: 'running' }), NOW)
    expect(settlement?.stepError).toMatch(/abandoned/i)
  })
})

describe('step closeout', () => {
  it('TC-STW-10: only unfinished steps are closed out', () => {
    expect(isUnfinishedStep('pending')).toBe(true)
    expect(isUnfinishedStep('running')).toBe(true)
    for (const status of ['completed', 'failed', 'skipped', 'awaiting_confirmation', null, undefined]) {
      expect(isUnfinishedStep(status), String(status)).toBe(false)
    }
  })
})
