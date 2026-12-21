-- Durable background queue for workflow dispatch / resume processing.

CREATE TABLE IF NOT EXISTS public.workflow_dispatch_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('run', 'confirm', 'skip')),
  step_id UUID NULL REFERENCES public.workflow_steps(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'retry', 'completed', 'dead_letter', 'cancelled')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_expires_at TIMESTAMPTZ NULL,
  locked_by TEXT NULL,
  last_error TEXT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  completed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_workflow_dispatch_jobs_ready
  ON public.workflow_dispatch_jobs (status, next_attempt_at, created_at);

CREATE INDEX IF NOT EXISTS idx_workflow_dispatch_jobs_workflow
  ON public.workflow_dispatch_jobs (workflow_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_dispatch_jobs_active_dedupe
  ON public.workflow_dispatch_jobs (dedupe_key)
  WHERE status IN ('queued', 'running', 'retry');

ALTER TABLE public.workflow_dispatch_jobs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'workflow_dispatch_jobs'
      AND policyname = 'workflow_dispatch_jobs_own'
  ) THEN
    CREATE POLICY workflow_dispatch_jobs_own
      ON public.workflow_dispatch_jobs
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.update_workflow_dispatch_jobs_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_workflow_dispatch_jobs_updated_at ON public.workflow_dispatch_jobs;
CREATE TRIGGER trg_workflow_dispatch_jobs_updated_at
  BEFORE UPDATE ON public.workflow_dispatch_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.update_workflow_dispatch_jobs_updated_at();
