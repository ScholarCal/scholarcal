import type { WorkflowAction, TrustLevel } from './types'

// Default trust levels per action.
// Users can override these via the trust_config table.
export const TRUST_DEFAULTS: Record<WorkflowAction, TrustLevel> = {
  check_availability: 'auto',
  resolve_contact: 'auto',
  create_event: 'auto',
  add_conferencing: 'auto',
  draft_email: 'auto',
  study_plan: 'auto',
  task_create: 'auto',
  task_schedule_block: 'confirm',
  task_complete: 'confirm',
  update_event: 'confirm',
  cancel_event: 'confirm',
  send_email: 'confirm',
  suggest_study_blocks: 'confirm',
  initiate_negotiation: 'auto',
  respond_to_negotiation: 'confirm',
  // A bulk mutation, and on a shared destination also a disclosure: it makes
  // previously private events visible to that calendar's members. MASTER_SPEC
  // section 3 requires both be confirmed separately.
  relocate_events: 'confirm',
  mcp_tool_call: 'confirm',
}
