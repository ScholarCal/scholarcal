/*
  # Task system (MVP)

  Adds:
  - tasks (task inbox model)
  - task_blocks (scheduled time blocks linked to user_events)
  - user_events.kind and user_events.task_id for calendar-native rendering
*/

CREATE TABLE IF NOT EXISTS public.tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT,
  due_at TIMESTAMPTZ,
  priority TEXT NOT NULL DEFAULT 'medium'
    CHECK (priority IN ('low', 'medium', 'high')),
  status TEXT NOT NULL DEFAULT 'inbox'
    CHECK (status IN ('inbox', 'ready', 'scheduled', 'in_progress', 'completed', 'canceled')),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_tasks_user_status_due
  ON public.tasks (user_id, status, due_at);

CREATE INDEX IF NOT EXISTS idx_tasks_user_created
  ON public.tasks (user_id, created_at DESC);

ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tasks'
      AND policyname = 'tasks_select_own'
  ) THEN
    CREATE POLICY tasks_select_own
      ON public.tasks
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tasks'
      AND policyname = 'tasks_insert_own'
  ) THEN
    CREATE POLICY tasks_insert_own
      ON public.tasks
      FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'tasks'
      AND policyname = 'tasks_update_own'
  ) THEN
    CREATE POLICY tasks_update_own
      ON public.tasks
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
      AND tablename = 'tasks'
      AND policyname = 'tasks_delete_own'
  ) THEN
    CREATE POLICY tasks_delete_own
      ON public.tasks
      FOR DELETE
      USING (auth.uid() = user_id);
  END IF;
END $$;

ALTER TABLE public.user_events
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'event'
    CHECK (kind IN ('event', 'task_block')),
  ADD COLUMN IF NOT EXISTS task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_user_events_task
  ON public.user_events (user_id, task_id)
  WHERE task_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.task_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_event_id UUID NOT NULL REFERENCES public.user_events(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  block_state TEXT NOT NULL DEFAULT 'tentative'
    CHECK (block_state IN ('tentative', 'confirmed', 'completed', 'canceled')),
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT task_blocks_time_valid CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_task_blocks_task_state
  ON public.task_blocks (task_id, block_state, start_time);

CREATE INDEX IF NOT EXISTS idx_task_blocks_user_time
  ON public.task_blocks (user_id, start_time);

CREATE UNIQUE INDEX IF NOT EXISTS idx_task_blocks_user_idempotency
  ON public.task_blocks (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE public.task_blocks ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'task_blocks'
      AND policyname = 'task_blocks_select_own'
  ) THEN
    CREATE POLICY task_blocks_select_own
      ON public.task_blocks
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'task_blocks'
      AND policyname = 'task_blocks_insert_own'
  ) THEN
    CREATE POLICY task_blocks_insert_own
      ON public.task_blocks
      FOR INSERT
      WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'task_blocks'
      AND policyname = 'task_blocks_update_own'
  ) THEN
    CREATE POLICY task_blocks_update_own
      ON public.task_blocks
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
      AND tablename = 'task_blocks'
      AND policyname = 'task_blocks_delete_own'
  ) THEN
    CREATE POLICY task_blocks_delete_own
      ON public.task_blocks
      FOR DELETE
      USING (auth.uid() = user_id);
  END IF;
END $$;
