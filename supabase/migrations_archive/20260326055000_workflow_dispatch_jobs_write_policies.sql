-- Allow authenticated users to enqueue and update their own workflow dispatch jobs.
-- Fixes RLS errors when inserting into workflow_dispatch_jobs from user-scoped API routes.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'workflow_dispatch_jobs'
      AND policyname = 'workflow_dispatch_jobs_insert_own'
  ) THEN
    CREATE POLICY workflow_dispatch_jobs_insert_own
      ON public.workflow_dispatch_jobs
      FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'workflow_dispatch_jobs'
      AND policyname = 'workflow_dispatch_jobs_update_own'
  ) THEN
    CREATE POLICY workflow_dispatch_jobs_update_own
      ON public.workflow_dispatch_jobs
      FOR UPDATE
      USING (auth.uid() = user_id)
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'workflow_dispatch_jobs'
      AND policyname = 'workflow_dispatch_jobs_delete_own'
  ) THEN
    CREATE POLICY workflow_dispatch_jobs_delete_own
      ON public.workflow_dispatch_jobs
      FOR DELETE
      USING (auth.uid() = user_id);
  END IF;
END $$;
