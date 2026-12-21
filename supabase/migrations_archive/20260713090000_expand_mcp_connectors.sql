-- Expand declarative MCP presets and allow MCP calls in assistant workflows.

ALTER TABLE public.mcp_connections
  DROP CONSTRAINT IF EXISTS mcp_connections_preset_id_check;

ALTER TABLE public.mcp_connections
  ADD CONSTRAINT mcp_connections_preset_id_check
  CHECK (preset_id IS NULL OR preset_id IN (
    'google_calendar', 'gmail', 'notion', 'slack', 'linear', 'drive'
  ));

-- Older deployments may have the original unnamed workflow action check.
DO $$
DECLARE
  constraint_name text;
BEGIN
  SELECT conname INTO constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.workflow_steps'::regclass
    AND contype = 'c'
    AND lower(pg_get_constraintdef(oid)) LIKE '%action%';

  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.workflow_steps DROP CONSTRAINT %I', constraint_name);
  END IF;
END $$;

ALTER TABLE public.workflow_steps
  ADD CONSTRAINT workflow_steps_action_check
  CHECK (action IN (
    'check_availability', 'resolve_contact', 'create_event',
    'add_conferencing', 'send_email', 'draft_email',
    'update_event', 'cancel_event', 'study_plan', 'study_blocks',
    'task_create', 'task_schedule_block', 'task_complete',
    'suggest_study_blocks', 'initiate_negotiation', 'respond_to_negotiation',
    'mcp_tool_call'
  ));
