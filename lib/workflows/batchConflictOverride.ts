/**
 * Durable side of an owner-approved conflict override on a planned batch
 * (AST-019, AST-020). Pure decisions live in lib/scheduling/conflictOverride.ts;
 * this module only reads and writes the workflow rows they apply to.
 */

import {
  buildConflictOverrideRecord,
  conflictsForStep,
  proposalMatchesTurn,
  withConflictOverride,
  type ConflictOverrideSource,
} from '@/lib/scheduling/conflictOverride'

type Db = { from: (table: string) => any }

export type PlannedBatchStep = {
  id: string
  action: string
  params: Record<string, unknown> | null
  status?: string
  trust_level?: string
}

/** How long a proposal card can still be confirmed by typing "yes". */
export const PENDING_CONFLICT_PROPOSAL_MAX_AGE_MS = 6 * 60 * 60 * 1000
const PENDING_CONFLICT_PROPOSAL_CANDIDATES = 5

/**
 * Record the owner's approval on every create_event step: `force` plus who
 * approved it and which events it overlaps. Returns the steps as written.
 */
export async function approveBatchConflictOverride(
  db: Db,
  workflowId: string,
  steps: readonly PlannedBatchStep[],
  source: ConflictOverrideSource,
  conflicts: ReadonlyArray<Record<string, unknown>> = [],
  now: Date = new Date(),
  reason?: string,
): Promise<PlannedBatchStep[]> {
  const written: PlannedBatchStep[] = []
  for (const step of steps) {
    if (step.action !== 'create_event') {
      written.push(step)
      continue
    }
    const params = step.params ?? {}
    const next = withConflictOverride(params, buildConflictOverrideRecord(source, conflictsForStep(conflicts, step.id), now, reason))
    if (next !== params) {
      const { error } = await db
        .from('workflow_steps')
        .update({ params: next })
        .eq('id', step.id)
        .eq('workflow_id', workflowId)
      if (error) throw new Error(error.message)
    }
    written.push({ ...step, params: next })
  }
  return written
}

/**
 * The batch confirmation itself: the owner's one confirmation covers every
 * create, so per-action `confirm` trust must not ask again item by item, then
 * the workflow leaves `planning`. Returns false when another confirmation
 * already started it (double tap, or a tap plus an approval in the chat).
 */
export async function startPlannedBatch(db: Db, userId: string, workflowId: string): Promise<boolean> {
  const { error: confirmStepsError } = await db
    .from('workflow_steps')
    .update({ trust_level: 'auto' })
    .eq('workflow_id', workflowId)
    .eq('action', 'create_event')
    .eq('status', 'pending')
    .eq('trust_level', 'confirm')
  if (confirmStepsError) throw new Error(confirmStepsError.message)

  const { data: startedWorkflow, error: startError } = await db
    .from('workflows')
    .update({ status: 'running', updated_at: new Date().toISOString() })
    .eq('id', workflowId)
    .eq('user_id', userId)
    .eq('status', 'planning')
    .select('id')
    .maybeSingle()
  if (startError) throw new Error(startError.message)
  return Boolean(startedWorkflow)
}

// A proposal the owner already confirmed (card tap, or a retried chat
// approval) is still found, so the reply says it is already being added instead
// of planning the same items again.
const PROPOSAL_STATUSES = ['planning', 'running', 'completed', 'awaiting_confirmation', 'awaiting_conflict_resolution']

/**
 * The planned batch the owner is answering when they approve a conflict
 * proposal in the conversation (the model reported it, AST-020): the newest recent workflow whose items are the ones
 * named in that reply. Only a `planning` one can still be confirmed.
 */
export async function findPendingConflictProposal(
  db: Db,
  userId: string,
  assistantTurn: string,
  now: Date = new Date(),
): Promise<{ workflowId: string; status: string; steps: PlannedBatchStep[] } | null> {
  const since = new Date(now.getTime() - PENDING_CONFLICT_PROPOSAL_MAX_AGE_MS).toISOString()
  const { data: workflows, error } = await db
    .from('workflows')
    .select('id,status,updated_at')
    .eq('user_id', userId)
    .in('status', PROPOSAL_STATUSES)
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(PENDING_CONFLICT_PROPOSAL_CANDIDATES)
  if (error || !Array.isArray(workflows)) return null

  for (const workflow of workflows as Array<{ id: string; status: string }>) {
    const { data: steps, error: stepsError } = await db
      .from('workflow_steps')
      .select('*')
      .eq('workflow_id', workflow.id)
      .order('step_order', { ascending: true })
    if (stepsError || !Array.isArray(steps)) continue
    if (proposalMatchesTurn(steps as PlannedBatchStep[], assistantTurn)) {
      return { workflowId: workflow.id, status: workflow.status, steps: steps as PlannedBatchStep[] }
    }
  }
  return null
}
