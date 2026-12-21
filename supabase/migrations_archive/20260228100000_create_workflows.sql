-- Workflow engine tables: workflows + workflow_steps
-- Supports multi-step agentic execution with trust-based autonomy

CREATE TABLE IF NOT EXISTS public.workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'planning'
    CHECK (status IN ('planning', 'running', 'awaiting_confirmation', 'completed', 'failed', 'cancelled')),
  original_message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workflows_user ON public.workflows(user_id, created_at DESC);

ALTER TABLE public.workflows ENABLE ROW LEVEL SECURITY;

CREATE POLICY workflows_own ON public.workflows FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.workflow_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  step_order INT NOT NULL,
  action TEXT NOT NULL
    CHECK (action IN (
      'check_availability', 'resolve_contact', 'create_event',
      'add_conferencing', 'send_email', 'draft_email',
      'update_event', 'cancel_event', 'study_plan'
    )),
  params JSONB NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed', 'skipped', 'awaiting_confirmation')),
  result JSONB,
  trust_level TEXT NOT NULL DEFAULT 'auto'
    CHECK (trust_level IN ('auto', 'confirm')),
  error TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_workflow_steps_workflow ON public.workflow_steps(workflow_id, step_order);

ALTER TABLE public.workflow_steps ENABLE ROW LEVEL SECURITY;

CREATE POLICY workflow_steps_own ON public.workflow_steps FOR ALL
  USING (workflow_id IN (SELECT id FROM public.workflows WHERE user_id = auth.uid()))
  WITH CHECK (workflow_id IN (SELECT id FROM public.workflows WHERE user_id = auth.uid()));
