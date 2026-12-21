/**
 * Settling workflows whose dispatcher is never coming back.
 *
 * A workflow is `running` while a dispatcher walks its steps. That state
 * depends on a live process, and when the process dies the row keeps the status
 * it was last given. `planning`, by contrast, is a complete batch proposal
 * waiting for the user's Confirm All.
 *
 * The distinction that matters here is between a workflow that is stuck and one
 * that is *waiting*. `planning`, `awaiting_confirmation`, and `awaiting_conflict_resolution`
 * are held open deliberately, by design, until the user answers — the user's
 * two open workflows are in exactly those states. Nothing here may touch them,
 * however old they get; a workflow the user has not got round to answering is
 * not a fault, and failing it would silently discard a pending decision.
 */

import type { WorkflowStatus, StepStatus } from './types'

export type WorkflowState = {
  id: string
  status: string
  updated_at?: string | null
  created_at?: string | null
}

export type WorkflowSettlement = {
  status: Extract<WorkflowStatus, 'failed'>
  /** Written to each unfinished step's `error`, since `workflows` has no error column. */
  stepError: string
  reason: 'plan_never_produced' | 'dispatcher_stopped_mid_run'
}

/** Already settled — nothing waits on these. */
const TERMINAL_WORKFLOW_STATUSES = new Set(['completed', 'failed', 'cancelled', 'canceled'])

/**
 * Held open for the user. Age means nothing here; these are never settled.
 * `planning` is the persisted state for a batch proposal shown with a single
 * Confirm All button. It is not an in-progress planner. Settling it after one
 * hour caused valid, unconfirmed plans to become failed workflows in
 * production (66 steps across recent batch proposals).
 */
const AWAITING_USER_STATUSES = new Set(['planning', 'awaiting_confirmation', 'awaiting_conflict_resolution'])

/** Step states that a settled workflow has to close out. */
const UNFINISHED_STEP_STATUSES = new Set<string>(['pending', 'running'])

/**
 * How long a workflow may sit untouched before it counts as abandoned.
 *
 * One hour. A workflow step is a single API call or model turn, so a run that
 * has not been written to in an hour has no process behind it — unlike a
 * recording, which can legitimately stay open far longer.
 */
export const DEFAULT_WORKFLOW_STALE_AFTER_MS = 60 * 60 * 1000

function lastTouchedMs(workflow: WorkflowState): number | null {
  for (const value of [workflow.updated_at, workflow.created_at]) {
    if (!value) continue
    const parsed = Date.parse(value)
    if (!Number.isNaN(parsed)) return parsed
  }
  return null
}

/** True for a step that a settling workflow should close out as failed. */
export function isUnfinishedStep(status: string | null | undefined): boolean {
  return UNFINISHED_STEP_STATUSES.has(status ?? '')
}

/** The status to give an unfinished step when its workflow is settled. */
export const SETTLED_STEP_STATUS: StepStatus = 'failed'

/**
 * What a stale workflow should settle to, or null to leave it alone.
 */
export function settleStaleWorkflow(
  workflow: WorkflowState,
  now: Date = new Date(),
  options: { staleAfterMs?: number } = {},
): WorkflowSettlement | null {
  if (TERMINAL_WORKFLOW_STATUSES.has(workflow.status)) return null
  if (AWAITING_USER_STATUSES.has(workflow.status)) return null

  const touched = lastTouchedMs(workflow)
  if (touched === null) return null
  if (now.getTime() - touched < (options.staleAfterMs ?? DEFAULT_WORKFLOW_STALE_AFTER_MS)) return null

  return {
    status: 'failed',
    stepError: 'Workflow was abandoned mid-run; no dispatcher remained to finish it.',
    reason: 'dispatcher_stopped_mid_run',
  }
}
