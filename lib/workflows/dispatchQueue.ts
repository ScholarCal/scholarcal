import type { SupabaseClient } from '@supabase/supabase-js'
import type { WorkflowRunResult } from './types'

export type WorkflowDispatchAction = 'run' | 'confirm' | 'skip' | 'resolve_conflict'
export type WorkflowDispatchJobStatus = 'queued' | 'running' | 'retry' | 'completed' | 'dead_letter' | 'cancelled'

export type WorkflowDispatchJob = {
  id: string
  workflow_id: string
  user_id: string
  action: WorkflowDispatchAction
  step_id: string | null
  dedupe_key: string
  status: WorkflowDispatchJobStatus
  attempt_count: number
  max_attempts: number
  next_attempt_at: string
  lease_expires_at: string | null
  locked_by: string | null
  last_error: string | null
  payload: Record<string, unknown>
  completed_at: string | null
  created_at: string
  updated_at: string
}

type EnqueueWorkflowDispatchInput = {
  workflowId: string
  userId: string
  action: WorkflowDispatchAction
  stepId?: string | null
  payload?: Record<string, unknown>
  maxAttempts?: number
}

const DEFAULT_MAX_ATTEMPTS = 5
const DEFAULT_LEASE_MS = 90_000

export function buildWorkflowDispatchDedupeKey(
  workflowId: string,
  action: WorkflowDispatchAction,
  stepId?: string | null
): string {
  if (stepId) return `${workflowId}:${action}:${stepId}`
  return `${workflowId}:${action}`
}

export function computeRetryDelayMs(attemptCount: number): number {
  const exponent = Math.max(0, attemptCount - 1)
  return Math.min(60_000, 1_000 * 2 ** exponent)
}

export function isRetryableWorkflowDispatchError(message: string): boolean {
  const normalized = message.toLowerCase()
  return [
    'timeout',
    'timed out',
    'temporar',
    'rate limit',
    'too many requests',
    'network',
    'econnreset',
    'socket hang up',
    '503',
    '502',
    '504',
  ].some((fragment) => normalized.includes(fragment))
}

function mapJob(row: Record<string, unknown>): WorkflowDispatchJob {
  return {
    id: row.id as string,
    workflow_id: row.workflow_id as string,
    user_id: row.user_id as string,
    action: row.action as WorkflowDispatchAction,
    step_id: (row.step_id as string | null) ?? null,
    dedupe_key: row.dedupe_key as string,
    status: row.status as WorkflowDispatchJobStatus,
    attempt_count: Number(row.attempt_count ?? 0),
    max_attempts: Number(row.max_attempts ?? DEFAULT_MAX_ATTEMPTS),
    next_attempt_at: row.next_attempt_at as string,
    lease_expires_at: (row.lease_expires_at as string | null) ?? null,
    locked_by: (row.locked_by as string | null) ?? null,
    last_error: (row.last_error as string | null) ?? null,
    payload: (row.payload as Record<string, unknown> | null) ?? {},
    completed_at: (row.completed_at as string | null) ?? null,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
  }
}

export async function enqueueWorkflowDispatch(
  supabase: SupabaseClient,
  input: EnqueueWorkflowDispatchInput
): Promise<WorkflowDispatchJob> {
  const dedupeKey = buildWorkflowDispatchDedupeKey(input.workflowId, input.action, input.stepId)
  const now = new Date().toISOString()

  const { data: existing } = await supabase
    .from('workflow_dispatch_jobs')
    .select('*')
    .eq('dedupe_key', dedupeKey)
    .in('status', ['queued', 'running', 'retry'])
    .maybeSingle()

  if (existing) return mapJob(existing as Record<string, unknown>)

  const { data, error } = await supabase
    .from('workflow_dispatch_jobs')
    .insert({
      workflow_id: input.workflowId,
      user_id: input.userId,
      action: input.action,
      step_id: input.stepId ?? null,
      dedupe_key: dedupeKey,
      status: 'queued',
      attempt_count: 0,
      max_attempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      next_attempt_at: now,
      payload: input.payload ?? {},
    })
    .select('*')
    .single()

  if (error || !data) {
    throw new Error(`Failed to enqueue workflow dispatch: ${error?.message ?? 'unknown error'}`)
  }

  return mapJob(data as Record<string, unknown>)
}

export async function claimWorkflowDispatchJobs(
  supabase: SupabaseClient,
  limit: number,
  workerId: string,
  now = new Date()
): Promise<WorkflowDispatchJob[]> {
  const nowIso = now.toISOString()
  const expiredLeaseIso = new Date(now.getTime() - DEFAULT_LEASE_MS).toISOString()

  const { data: candidates, error } = await supabase
    .from('workflow_dispatch_jobs')
    .select('*')
    .or(`and(status.in.(queued,retry),next_attempt_at.lte.${nowIso}),and(status.eq.running,lease_expires_at.lt.${expiredLeaseIso})`)
    .order('created_at', { ascending: true })
    .limit(limit)

  if (error || !candidates) {
    throw new Error(`Failed to claim workflow dispatch jobs: ${error?.message ?? 'unknown error'}`)
  }

  const claimed: WorkflowDispatchJob[] = []

  for (const candidate of candidates as Record<string, unknown>[]) {
    const leaseExpiresAt = new Date(now.getTime() + DEFAULT_LEASE_MS).toISOString()
    const candidateStatus = candidate.status as WorkflowDispatchJobStatus
    const { data: updated } = await supabase
      .from('workflow_dispatch_jobs')
      .update({
        status: 'running',
        locked_by: workerId,
        lease_expires_at: leaseExpiresAt,
        attempt_count: Number(candidate.attempt_count ?? 0) + 1,
      })
      .eq('id', candidate.id as string)
      .eq('status', candidateStatus)
      .select('*')
      .maybeSingle()

    if (updated) {
      claimed.push(mapJob(updated as Record<string, unknown>))
    }
  }

  return claimed
}

export async function completeWorkflowDispatchJob(
  supabase: SupabaseClient,
  jobId: string
): Promise<void> {
  const { error } = await supabase
    .from('workflow_dispatch_jobs')
    .update({
      status: 'completed',
      completed_at: new Date().toISOString(),
      lease_expires_at: null,
      locked_by: null,
      last_error: null,
    })
    .eq('id', jobId)

  if (error) {
    throw new Error(`Failed to complete workflow dispatch job: ${error.message}`)
  }
}

export async function failWorkflowDispatchJob(
  supabase: SupabaseClient,
  job: WorkflowDispatchJob,
  errorMessage: string
): Promise<WorkflowDispatchJobStatus> {
  const retryable = isRetryableWorkflowDispatchError(errorMessage)
  const exhausted = job.attempt_count >= job.max_attempts

  if (!retryable || exhausted) {
    const { error } = await supabase
      .from('workflow_dispatch_jobs')
      .update({
        status: 'dead_letter',
        last_error: errorMessage,
        completed_at: new Date().toISOString(),
        lease_expires_at: null,
        locked_by: null,
      })
      .eq('id', job.id)

    if (error) {
      throw new Error(`Failed to dead-letter workflow dispatch job: ${error.message}`)
    }

    return 'dead_letter'
  }

  const delayMs = computeRetryDelayMs(job.attempt_count)
  const nextAttemptAt = new Date(Date.now() + delayMs).toISOString()

  const { error } = await supabase
    .from('workflow_dispatch_jobs')
    .update({
      status: 'retry',
      last_error: errorMessage,
      next_attempt_at: nextAttemptAt,
      lease_expires_at: null,
      locked_by: null,
    })
    .eq('id', job.id)

  if (error) {
    throw new Error(`Failed to reschedule workflow dispatch job: ${error.message}`)
  }

  return 'retry'
}

export function isTerminalWorkflowResult(result: WorkflowRunResult): boolean {
  return result.status === 'completed'
    || result.status === 'failed'
    || result.status === 'cancelled'
    || result.status === 'awaiting_confirmation'
    || result.status === 'awaiting_conflict_resolution'
}
