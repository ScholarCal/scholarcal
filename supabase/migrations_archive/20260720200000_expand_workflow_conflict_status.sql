-- Conflict-aware event creation pauses workflows and individual steps while
-- the user chooses a suggested replacement time. Keep database constraints in
-- sync with the workflow state machine before that path is enabled in runtime.

ALTER TABLE public.workflows
  DROP CONSTRAINT IF EXISTS workflows_status_check;

ALTER TABLE public.workflows
  ADD CONSTRAINT workflows_status_check
  CHECK (status IN (
    'planning',
    'running',
    'awaiting_confirmation',
    'awaiting_conflict_resolution',
    'completed',
    'failed',
    'cancelled'
  ));

ALTER TABLE public.workflow_steps
  DROP CONSTRAINT IF EXISTS workflow_steps_status_check;

ALTER TABLE public.workflow_steps
  ADD CONSTRAINT workflow_steps_status_check
  CHECK (status IN (
    'pending',
    'running',
    'completed',
    'failed',
    'skipped',
    'awaiting_confirmation',
    'awaiting_conflict_resolution'
  ));
