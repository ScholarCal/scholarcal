-- Durable task state for paired A2A skills that are not new meeting proposals.

ALTER TABLE public.a2a_inbound_requests
  ALTER COLUMN negotiation_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS skill text NOT NULL DEFAULT 'schedule_meeting'
    CHECK (skill IN ('schedule_meeting', 'share_availability', 'reschedule', 'cancel', 'delegate_task')),
  ADD COLUMN IF NOT EXISTS task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS task_state text NOT NULL DEFAULT 'input-required'
    CHECK (task_state IN ('submitted', 'working', 'input-required', 'completed', 'failed', 'canceled')),
  ADD COLUMN IF NOT EXISTS context_id text,
  ADD COLUMN IF NOT EXISTS response jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS a2a_inbound_task_idx
  ON public.a2a_inbound_requests (task_id)
  WHERE task_id IS NOT NULL;
