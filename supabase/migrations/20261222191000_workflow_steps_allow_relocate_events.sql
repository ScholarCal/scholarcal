-- AST-078: the planner emits relocate_events ("move these events to my shared calendar")
-- and the orchestrator executes it, but workflow_steps_action_check never listed it, so the
-- step insert failed with "violates check constraint workflow_steps_action_check".
-- Same list as the baseline plus relocate_events. Idempotent.
ALTER TABLE public.workflow_steps DROP CONSTRAINT IF EXISTS workflow_steps_action_check;
ALTER TABLE public.workflow_steps ADD CONSTRAINT workflow_steps_action_check CHECK ((action = ANY (ARRAY[
  'check_availability'::text, 'resolve_contact'::text, 'create_event'::text, 'add_conferencing'::text,
  'send_email'::text, 'draft_email'::text, 'update_event'::text, 'cancel_event'::text,
  'study_plan'::text, 'study_blocks'::text, 'task_create'::text, 'task_schedule_block'::text,
  'task_complete'::text, 'suggest_study_blocks'::text, 'initiate_negotiation'::text,
  'respond_to_negotiation'::text, 'mcp_tool_call'::text, 'relocate_events'::text
])));
