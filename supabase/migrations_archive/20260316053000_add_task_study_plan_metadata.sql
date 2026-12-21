ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS source_type TEXT NOT NULL DEFAULT 'manual'
    CHECK (source_type IN ('manual', 'canvas_assignment', 'calendar_event')),
  ADD COLUMN IF NOT EXISTS source_ref TEXT,
  ADD COLUMN IF NOT EXISTS estimated_hours NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS study_plan_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS study_plan_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_user_source_ref
  ON public.tasks (user_id, source_type, source_ref);
