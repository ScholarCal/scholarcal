import type { SupabaseClient } from '@supabase/supabase-js'

export type WorkflowAction =
  | 'check_availability'
  | 'resolve_contact'
  | 'create_event'
  | 'add_conferencing'
  | 'send_email'
  | 'draft_email'
  | 'update_event'
  | 'cancel_event'
  | 'study_plan'
  | 'task_create'
  | 'task_schedule_block'
  | 'task_complete'
  | 'suggest_study_blocks'
  | 'initiate_negotiation'
  | 'respond_to_negotiation'
  | 'relocate_events'
  | 'mcp_tool_call'

export type WorkflowStatus =
  | 'planning'
  | 'running'
  | 'awaiting_confirmation'
  | 'awaiting_conflict_resolution'
  | 'completed'
  | 'failed'
  | 'cancelled'

export type StepStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'awaiting_confirmation'
  | 'awaiting_conflict_resolution'

export type StepConflictInfo = {
  conflicts: Array<{ title: string; start_time: string; end_time: string }>
  suggestedTime: { start: string; end: string; display: string } | null
}

export type TrustLevel = 'auto' | 'confirm' | 'deny'

export type WorkflowRow = {
  id: string
  user_id: string
  status: WorkflowStatus
  original_message: string
  created_at: string
  updated_at: string
}

export type WorkflowStepRow = {
  id: string
  workflow_id: string
  step_order: number
  action: WorkflowAction
  params: Record<string, unknown>
  status: StepStatus
  result: Record<string, unknown> | null
  trust_level: string
  error: string | null
  started_at: string | null
  completed_at: string | null
}

export type StepResult =
  | { status: 'completed'; result: Record<string, unknown> }
  | { status: 'failed'; error: string }
  | { status: 'skipped'; reason: string }
  | { status: 'awaiting_conflict_resolution'; conflict: StepConflictInfo }

// Each executor receives the Supabase client, user ID, step params,
// and a map of prior completed step results keyed by step_order.
export type StepExecutor = (
  supabase: SupabaseClient,
  userId: string,
  params: Record<string, unknown>,
  priorResults: Map<number, Record<string, unknown>>,
) => Promise<StepResult>

export type WorkflowRunResult = {
  workflowId: string
  status: WorkflowStatus
  steps: WorkflowStepRow[]
  awaitingStep: WorkflowStepRow | null
}
