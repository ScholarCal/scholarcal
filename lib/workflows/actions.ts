import type { WorkflowAction } from './types'

/**
 * The actions a workflow step may actually carry.
 *
 * Single source of truth, and deliberately narrower than `WorkflowAction`.
 * Three lists used to disagree about what a step could be:
 *
 *   - `workflowStepSchema` in lib/scheduling/schema.ts accepted 14 actions
 *   - `WorkflowAction` in ./types declared 16
 *   - the orchestrator's EXECUTORS map implemented 7
 *
 * Anything in the gap validated cleanly, was planned, was shown to the user,
 * was confirmed by the user, and only then failed with "No executor for
 * action: …" — the worst possible place to discover it. That is what happened
 * to a "move the quiz and exam up" request, which plans as `update_event`.
 *
 * Both ends now derive from this array: the Zod enum that bounds what the model
 * may emit, and the executor registry that must cover every entry. Adding a
 * name here without an executor is a compile error, and an executor cannot be
 * reached without a name here.
 *
 * `study_plan` is both a top-level intent and a step: as a step it lets one
 * message mix deadline-driven work ("6-7 hours of CEN homework by Sunday")
 * with fixed-time events ("stats exam 6-8pm today"), which a single top-level
 * intent per turn cannot express.
 *
 * Excluded on purpose:
 *   - `study_blocks` is a top-level intent with its own schema, handled by the
 *     assistant route, not a step inside a workflow.
 *   - `task_create` / `task_schedule_block` / `task_complete` are declared in
 *     `WorkflowAction` and `TRUST_DEFAULTS` but have no implementation anywhere.
 *     They stay out until one exists.
 */
export const EXECUTABLE_WORKFLOW_ACTIONS = [
  'check_availability',
  'resolve_contact',
  'create_event',
  'update_event',
  'study_plan',
  'cancel_event',
  'add_conferencing',
  'send_email',
  'draft_email',
  'suggest_study_blocks',
  'initiate_negotiation',
  'respond_to_negotiation',
  'relocate_events',
  'mcp_tool_call',
] as const

export type ExecutableWorkflowAction = (typeof EXECUTABLE_WORKFLOW_ACTIONS)[number]

/**
 * Compile-time proof that every executable action is a real `WorkflowAction`.
 * Without this, a typo here would be accepted by the Zod enum and then miss the
 * executor registry at runtime — reintroducing the exact bug this file exists
 * to prevent.
 */
const _executableActionsAreWorkflowActions: readonly WorkflowAction[] =
  EXECUTABLE_WORKFLOW_ACTIONS
void _executableActionsAreWorkflowActions
