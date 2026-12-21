import type { SupabaseClient } from '@supabase/supabase-js'
import type { WorkflowAction, WorkflowRunResult, WorkflowStepRow, StepResult, StepExecutor, StepStatus, TrustLevel } from './types'
import { TRUST_DEFAULTS } from './trustDefaults'
import { evaluateRules } from '@/lib/rules/evaluator'
import {
  executeCheckAvailability,
  executeResolveContact,
  executeCreateEvent,
  executeUpdateEvent,
  executeRelocateEvents,
  executeCancelEvent,
  executeStudyPlan,
  executeAddConferencing,
  executeSendEmail,
  executeDraftEmail,
  executeSuggestStudyBlocks,
  executeInitiateNegotiation,
  executeRespondToNegotiation,
  executeMcpToolCall,
} from './executors'
import type { ExecutableWorkflowAction } from './actions'
import { currentAgentFeature, runAsAgent } from '@/lib/integrations/googleMcp/origin'

type StepInput = {
  action: string
  params: Record<string, unknown>
  depends_on?: number[]
}

// ── Step executor registry ──────────────────────────────────────────────────
// Exhaustive over ExecutableWorkflowAction on purpose. This was previously
// Partial<Record<WorkflowAction, …>>, which made a missing executor legal to
// the compiler — nine of sixteen actions had no implementation, and a step
// carrying one of them failed at runtime *after* the user had confirmed the
// workflow. A full Record turns that into a build error instead.
const EXECUTORS: Record<ExecutableWorkflowAction, StepExecutor> = {
  check_availability: executeCheckAvailability,
  resolve_contact: executeResolveContact,
  create_event: executeCreateEvent,
  update_event: executeUpdateEvent,
  cancel_event: executeCancelEvent,
  study_plan: executeStudyPlan,
  add_conferencing: executeAddConferencing,
  send_email: executeSendEmail,
  draft_email: executeDraftEmail,
  suggest_study_blocks: executeSuggestStudyBlocks,
  initiate_negotiation: executeInitiateNegotiation,
  respond_to_negotiation: executeRespondToNegotiation,
  relocate_events: executeRelocateEvents,
  mcp_tool_call: executeMcpToolCall,
}

// ── Resolve trust level for a step ──────────────────────────────────────────
async function resolveTrustLevel(
  supabase: SupabaseClient,
  userId: string,
  action: WorkflowAction,
): Promise<TrustLevel> {
  // Check for user override
  const { data } = await supabase
    .from('trust_config')
    .select('trust_level')
    .eq('user_id', userId)
    .eq('action', action)
    .maybeSingle()

  const level = (data?.trust_level as TrustLevel | undefined) ?? TRUST_DEFAULTS[action] ?? 'confirm'
  // An email never goes out without the owner's click (SEC-013): a saved
  // `auto` for send_email asks instead. `deny` still skips it.
  if (action === 'send_email' && level === 'auto') return 'confirm'
  return level
}

// ── Create workflow + steps in DB ───────────────────────────────────────────
export async function createWorkflow(
  supabase: SupabaseClient,
  userId: string,
  originalMessage: string,
  steps: StepInput[],
  options: { deferUntilBatchConfirmation?: boolean } = {},
): Promise<string> {
  const { data: workflow, error: wfError } = await supabase
    .from('workflows')
    .insert({
      user_id: userId,
      status: options.deferUntilBatchConfirmation ? 'planning' : 'running',
      original_message: originalMessage,
    })
    .select('id')
    .single()

  if (wfError || !workflow) {
    throw new Error(`Failed to create workflow: ${wfError?.message ?? 'unknown'}`)
  }

  const workflowId = workflow.id

  // Resolve trust levels and insert steps
  const stepRows = await Promise.all(
    steps.map(async (step, i) => {
      const trustLevel = await resolveTrustLevel(supabase, userId, step.action as WorkflowAction)
      return {
        workflow_id: workflowId,
        step_order: i,
        action: step.action,
        params: { ...step.params, depends_on: step.depends_on },
        status: 'pending' as const,
        trust_level: trustLevel,
      }
    })
  )

  const { error: stepsError } = await supabase
    .from('workflow_steps')
    .insert(stepRows)

  if (stepsError) {
    throw new Error(`Failed to create workflow steps: ${stepsError.message}`)
  }

  return workflowId
}

// ── Load workflow state ─────────────────────────────────────────────────────
async function loadWorkflow(
  supabase: SupabaseClient,
  workflowId: string,
): Promise<{ status: string; steps: WorkflowStepRow[] }> {
  const { data: wf } = await supabase
    .from('workflows')
    .select('status')
    .eq('id', workflowId)
    .single()

  const { data: steps } = await supabase
    .from('workflow_steps')
    .select('*')
    .eq('workflow_id', workflowId)
    .order('step_order', { ascending: true })

  return { status: wf?.status ?? 'failed', steps: (steps ?? []) as WorkflowStepRow[] }
}

// ── Pause a step awaiting conflict resolution ───────────────────────────────
async function persistAwaitingConflict(
  supabase: SupabaseClient,
  workflowId: string,
  stepId: string,
  result: Extract<StepResult, { status: 'awaiting_conflict_resolution' }>,
): Promise<WorkflowRunResult> {
  await supabase
    .from('workflow_steps')
    .update({ status: 'awaiting_conflict_resolution', result: result.conflict, started_at: new Date().toISOString() })
    .eq('id', stepId)

  await supabase
    .from('workflows')
    .update({ status: 'awaiting_conflict_resolution', updated_at: new Date().toISOString() })
    .eq('id', workflowId)

  const updated = await loadWorkflow(supabase, workflowId)
  const awaitingStep = updated.steps.find(s => s.id === stepId) ?? null
  return { workflowId, status: 'awaiting_conflict_resolution', steps: updated.steps, awaitingStep }
}

// ── Build prior results map from completed steps ────────────────────────────
function buildPriorResults(steps: WorkflowStepRow[]): Map<number, Record<string, unknown>> {
  const map = new Map<number, Record<string, unknown>>()
  for (const step of steps) {
    if (step.status === 'completed' && step.result) {
      map.set(step.step_order, step.result)
    }
  }
  return map
}

// ── Execute a single step ───────────────────────────────────────────────────
async function executeStep(
  supabase: SupabaseClient,
  userId: string,
  step: WorkflowStepRow,
  priorResults: Map<number, Record<string, unknown>>,
): Promise<StepResult> {
  // Lookup by plain string, not a cast. `step.action` comes back from the DB
  // and may predate the current registry (an in-flight workflow saved before a
  // deploy), so the miss is still handled — but it can no longer be caused by
  // an action the schema accepts and the registry forgot.
  const executor = (EXECUTORS as Record<string, StepExecutor | undefined>)[step.action]
  if (!executor) {
    return { status: 'failed', error: `No executor for action: ${step.action}` }
  }

  return executor(supabase, userId, step.params, priorResults)
}

// ── Run workflow — execute steps sequentially until done or paused ───────────
export async function runWorkflow(
  supabase: SupabaseClient,
  userId: string,
  workflowId: string,
): Promise<WorkflowRunResult> {
  const { steps } = await loadWorkflow(supabase, workflowId)
  const priorResults = buildPriorResults(steps)

  for (const step of steps) {
    if (step.status !== 'pending') continue

    // Check trust level
    if (step.trust_level === 'confirm') {
      // Pause workflow — mark step as awaiting confirmation
      await supabase
        .from('workflow_steps')
        .update({ status: 'awaiting_confirmation', started_at: new Date().toISOString() })
        .eq('id', step.id)

      await supabase
        .from('workflows')
        .update({ status: 'awaiting_confirmation', updated_at: new Date().toISOString() })
        .eq('id', workflowId)

      // Reload to get updated state
      const updated = await loadWorkflow(supabase, workflowId)
      const awaitingStep = updated.steps.find(s => s.status === 'awaiting_confirmation') ?? null
      return { workflowId, status: 'awaiting_confirmation', steps: updated.steps, awaitingStep }
    }

    if (step.trust_level === 'deny') {
      await supabase
        .from('workflow_steps')
        .update({ status: 'skipped', error: 'Denied by trust config', completed_at: new Date().toISOString() })
        .eq('id', step.id)
      continue
    }

    // Evaluate user rules before execution
    const ruleResult = await evaluateRules(supabase, userId, step.action, step.params)
    if (!ruleResult.allowed) {
      const violationMsg = ruleResult.violations.map(v => `Rule "${v.ruleText}": ${v.reason}`).join('; ')
      await supabase
        .from('workflow_steps')
        .update({ status: 'failed', error: `Blocked by rule: ${violationMsg}`, completed_at: new Date().toISOString() })
        .eq('id', step.id)

      await supabase
        .from('workflows')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', workflowId)

      const updated = await loadWorkflow(supabase, workflowId)
      return { workflowId, status: 'failed', steps: updated.steps, awaitingStep: null }
    }

    // Apply soft modifications from rules
    for (const mod of ruleResult.modifications) {
      step.params[mod.field] = mod.value
    }

    // Auto-execute
    await supabase
      .from('workflow_steps')
      .update({ status: 'running', started_at: new Date().toISOString() })
      .eq('id', step.id)

    // No one pressed anything for this step: the model planned it and the
    // runner is carrying it out, so it runs as agent access (SEC-015, SEC-014).
    const result = await runAsAgent(currentAgentFeature() ?? 'workflow_auto_step', () => executeStep(supabase, userId, step, priorResults))

    if (result.status === 'awaiting_conflict_resolution') {
      return persistAwaitingConflict(supabase, workflowId, step.id, result)
    } else if (result.status === 'completed') {
      await supabase
        .from('workflow_steps')
        .update({ status: 'completed', result: result.result, completed_at: new Date().toISOString() })
        .eq('id', step.id)
      priorResults.set(step.step_order, result.result)
    } else if (result.status === 'failed') {
      await supabase
        .from('workflow_steps')
        .update({ status: 'failed', error: result.error, completed_at: new Date().toISOString() })
        .eq('id', step.id)

      await supabase
        .from('workflows')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', workflowId)

      const updated = await loadWorkflow(supabase, workflowId)
      return { workflowId, status: 'failed', steps: updated.steps, awaitingStep: null }
    } else {
      // skipped
      await supabase
        .from('workflow_steps')
        .update({ status: 'skipped', error: result.reason, completed_at: new Date().toISOString() })
        .eq('id', step.id)
    }
  }

  // All steps processed
  await supabase
    .from('workflows')
    .update({ status: 'completed', updated_at: new Date().toISOString() })
    .eq('id', workflowId)

  const final = await loadWorkflow(supabase, workflowId)
  return { workflowId, status: 'completed', steps: final.steps, awaitingStep: null }
}

/**
 * Step states that are already decided. A confirm for one of these has nothing
 * left to do, so it is a duplicate rather than a mistake.
 */
const TERMINAL_STEP_STATUSES = new Set<StepStatus>(['completed', 'failed', 'skipped'])

// ── Confirm a paused step and resume ────────────────────────────────────────
export async function confirmStep(
  supabase: SupabaseClient,
  userId: string,
  workflowId: string,
  stepId: string,
): Promise<WorkflowRunResult> {
  const { steps } = await loadWorkflow(supabase, workflowId)
  const step = steps.find(s => s.id === stepId)

  if (!step) {
    throw new Error('Step not found or not awaiting confirmation')
  }

  // Confirming a step that is already resolved is a duplicate delivery, not an
  // error. The dispatch queue is at-least-once and its dedupe index is partial
  // — `WHERE status IN ('queued','running','retry')` — so a job drops out of it
  // the moment it completes and an identical confirm arriving moments later
  // inserts freely. That is exactly what happened on 2026-08-14: an email
  // send_email step completed at 19:22:34.911, a second confirm for the same
  // step landed at 19:22:37.585, and this function threw. The email had gone
  // out, and the user was told the workflow failed.
  //
  // Reporting failure for work that succeeded is the worst outcome available
  // here, because the obvious response is to retry and send the email twice.
  // So a terminal step returns current state as success and does nothing.
  if (TERMINAL_STEP_STATUSES.has(step.status)) {
    const current = await loadWorkflow(supabase, workflowId)
    return {
      workflowId,
      status: current.status as WorkflowRunResult['status'],
      steps: current.steps,
      awaitingStep: current.steps.find((s) => s.status === 'awaiting_confirmation') ?? null,
    }
  }

  if (step.status !== 'awaiting_confirmation') {
    throw new Error('Step not found or not awaiting confirmation')
  }

  const priorResults = buildPriorResults(steps)

  // Execute the confirmed step
  await supabase
    .from('workflow_steps')
    .update({ status: 'running' })
    .eq('id', stepId)

  const result = await executeStep(supabase, userId, step, priorResults)

  if (result.status === 'completed') {
    await supabase
      .from('workflow_steps')
      .update({ status: 'completed', result: result.result, completed_at: new Date().toISOString() })
      .eq('id', stepId)
  } else if (result.status === 'failed') {
    await supabase
      .from('workflow_steps')
      .update({ status: 'failed', error: result.error, completed_at: new Date().toISOString() })
      .eq('id', stepId)

    await supabase
      .from('workflows')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('id', workflowId)

    const updated = await loadWorkflow(supabase, workflowId)
    return { workflowId, status: 'failed', steps: updated.steps, awaitingStep: null }
  } else if (result.status === 'awaiting_conflict_resolution') {
    return persistAwaitingConflict(supabase, workflowId, step.id, result)
  }

  // Resume remaining steps
  await supabase
    .from('workflows')
    .update({ status: 'running', updated_at: new Date().toISOString() })
    .eq('id', workflowId)

  return runWorkflow(supabase, userId, workflowId)
}

// ── Resolve a conflict-paused step and resume ───────────────────────────────
export async function resolveConflictStep(
  supabase: SupabaseClient,
  userId: string,
  workflowId: string,
  stepId: string,
  resolution: 'use_suggested' | 'force' | 'skip',
): Promise<WorkflowRunResult> {
  const { status: workflowStatus, steps } = await loadWorkflow(supabase, workflowId)
  // A cancelled workflow writes nothing more, even from a stale "Schedule anyway"
  // on another chat's card. Answer with its cancelled state so the dispatch
  // worker completes the job instead of recording a failure over the cancel.
  if (workflowStatus === 'cancelled') {
    return { workflowId, status: 'cancelled', steps, awaitingStep: null }
  }
  const step = steps.find(s => s.id === stepId)

  if (!step || step.status !== 'awaiting_conflict_resolution') {
    throw new Error('Step not found or not awaiting conflict resolution')
  }

  if (resolution === 'skip') {
    await supabase
      .from('workflow_steps')
      .update({ status: 'skipped', error: 'Skipped by user', completed_at: new Date().toISOString() })
      .eq('id', stepId)

    await supabase
      .from('workflows')
      .update({ status: 'running', updated_at: new Date().toISOString() })
      .eq('id', workflowId)

    return runWorkflow(supabase, userId, workflowId)
  }

  const conflictInfo = step.result as { suggestedTime: { start: string; end: string } | null } | null
  if (resolution === 'use_suggested' && !conflictInfo?.suggestedTime) {
    throw new Error('No suggested time is available for this step')
  }

  const retryParams = resolution === 'force'
    ? { ...step.params, force: true }
    : { ...step.params, override_start_iso: conflictInfo!.suggestedTime!.start, override_end_iso: conflictInfo!.suggestedTime!.end }

  const priorResults = buildPriorResults(steps)

  await supabase
    .from('workflow_steps')
    .update({ status: 'running' })
    .eq('id', stepId)

  const result = await executeStep(supabase, userId, { ...step, params: retryParams }, priorResults)

  if (result.status === 'awaiting_conflict_resolution') {
    return persistAwaitingConflict(supabase, workflowId, stepId, result)
  } else if (result.status === 'completed') {
    await supabase
      .from('workflow_steps')
      .update({ status: 'completed', result: result.result, params: retryParams, completed_at: new Date().toISOString() })
      .eq('id', stepId)
  } else if (result.status === 'failed') {
    await supabase
      .from('workflow_steps')
      .update({ status: 'failed', error: result.error, completed_at: new Date().toISOString() })
      .eq('id', stepId)

    await supabase
      .from('workflows')
      .update({ status: 'failed', updated_at: new Date().toISOString() })
      .eq('id', workflowId)

    const updated = await loadWorkflow(supabase, workflowId)
    return { workflowId, status: 'failed', steps: updated.steps, awaitingStep: null }
  }

  await supabase
    .from('workflows')
    .update({ status: 'running', updated_at: new Date().toISOString() })
    .eq('id', workflowId)

  return runWorkflow(supabase, userId, workflowId)
}

// ── Skip a step and resume ──────────────────────────────────────────────────
export async function skipStep(
  supabase: SupabaseClient,
  userId: string,
  workflowId: string,
  stepId: string,
): Promise<WorkflowRunResult> {
  await supabase
    .from('workflow_steps')
    .update({ status: 'skipped', error: 'Skipped by user', completed_at: new Date().toISOString() })
    .eq('id', stepId)

  await supabase
    .from('workflows')
    .update({ status: 'running', updated_at: new Date().toISOString() })
    .eq('id', workflowId)

  return runWorkflow(supabase, userId, workflowId)
}

// ── Cancel entire workflow ──────────────────────────────────────────────────
export async function cancelWorkflow(
  supabase: SupabaseClient,
  workflowId: string,
): Promise<WorkflowRunResult> {
  // Mark all pending/awaiting steps as skipped
  await supabase
    .from('workflow_steps')
    .update({ status: 'skipped', error: 'Workflow cancelled', completed_at: new Date().toISOString() })
    .eq('workflow_id', workflowId)
    .in('status', ['pending', 'awaiting_confirmation', 'awaiting_conflict_resolution'])

  await supabase
    .from('workflows')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() })
    .eq('id', workflowId)

  const final = await loadWorkflow(supabase, workflowId)
  return { workflowId, status: 'cancelled', steps: final.steps, awaitingStep: null }
}
